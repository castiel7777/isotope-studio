import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import {
  getActiveQuestions,
  filterQuestionsByRoomSettings,
} from "../../firebase/questionService.js";
import { SCORE_CONFIG } from "../../config/gameConfig.js";

import { normalizeAnswer } from "../../utils/normalizeAnswer.js";

import "./Game.css";

const DEFAULT_QUESTION_TIME = 60;
const MAX_POINTS = Number(SCORE_CONFIG.REGULAR_MAX || 100);
const MIN_POINTS_MULTIPLIER = 0.35;
const SPEED_POWER = 1.35;
const STREAK_BONUS_STEP = 50;
const MAX_STREAK_BONUS = 250;

function calculateQuestionScore(timeLeft, totalTime, streak) {
  const timeRatio = Math.max(0, Math.min(timeLeft / totalTime, 1));

  const speedScore = Math.round(
    MAX_POINTS *
      (MIN_POINTS_MULTIPLIER +
        (1 - MIN_POINTS_MULTIPLIER) * Math.pow(timeRatio, SPEED_POWER))
  );

  const streakBonus = Math.min(streak * STREAK_BONUS_STEP, MAX_STREAK_BONUS);

  return speedScore + streakBonus;
}

function getQuestionText(question) {
  return question?.question || question?.text || question?.title || "კითხვა ვერ მოიძებნა";
}

function getMainAnswer(question) {
  return question?.answer || question?.correctAnswer || "";
}

function getAcceptedAnswers(question) {
  if (Array.isArray(question?.acceptedAnswers)) {
    return question.acceptedAnswers;
  }

  if (Array.isArray(question?.answers)) {
    return question.answers;
  }

  const mainAnswer = getMainAnswer(question);

  if (mainAnswer) {
    return [mainAnswer];
  }

  return [];
}

function Game() {
  const roomSettings = useMemo(() => ({
    roomName: "Quick Game",
    questionTime: DEFAULT_QUESTION_TIME,
    questionCount: 10,
  }), []);

  const lobbyData = null;

  const QUESTION_TIME = Number(roomSettings.questionTime || DEFAULT_QUESTION_TIME);

  const initialTeams = useMemo(() => {
    if (lobbyData?.teams?.length) {
      return lobbyData.teams.map((team) => ({
        ...team,
        score: 0,
        correct: 0,
        streak: 0,
        bestStreak: 0,
        lastPoints: 0,
      }));
    }

    return [
      {
        id: 1,
        name: "გუნდი 1",
        players: [{ id: "solo", name: "მოთამაშე", isCaptain: true }],
        score: 0,
        correct: 0,
        streak: 0,
        bestStreak: 0,
        lastPoints: 0,
      },
    ];
  }, [lobbyData]);

  const [questions, setQuestions] = useState([]);
  const [questionsLoading, setQuestionsLoading] = useState(true);
  const [questionsError, setQuestionsError] = useState("");

  const [currentIndex, setCurrentIndex] = useState(0);
  const [timeLeft, setTimeLeft] = useState(QUESTION_TIME);
  const [answer, setAnswer] = useState("");
  const [teams, setTeams] = useState(initialTeams);
  const [selectedTeamId, setSelectedTeamId] = useState(initialTeams[0]?.id || 1);
  const [isAnswered, setIsAnswered] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [gameFinished, setGameFinished] = useState(false);

  const selectedTeam = teams.find(
    (team) => String(team.id) === String(selectedTeamId)
  );

  const sortedTeams = useMemo(() => {
    return [...teams].sort((a, b) => b.score - a.score);
  }, [teams]);

  const currentQuestion = questions[currentIndex];

  useEffect(() => {
    async function loadQuestions() {
      setQuestionsLoading(true);
      setQuestionsError("");

      try {
        const teamQuestionSets = lobbyData?.teamQuestionSets;

        if (teamQuestionSets) {
          const bySelectedTeam = teamQuestionSets[String(selectedTeamId)];
          const byNumberTeam = teamQuestionSets[Number(selectedTeamId)];

          const selectedTeamQuestions =
            bySelectedTeam || byNumberTeam || Object.values(teamQuestionSets)[0];

          if (Array.isArray(selectedTeamQuestions) && selectedTeamQuestions.length > 0) {
            setQuestions(selectedTeamQuestions);
            setQuestionsLoading(false);
            return;
          }
        }

        const firestoreQuestions = await getActiveQuestions();

        let filteredQuestions = firestoreQuestions;

        try {
          filteredQuestions = filterQuestionsByRoomSettings(
            firestoreQuestions,
            roomSettings
          );
        } catch {
          filteredQuestions = firestoreQuestions;
        }

        const count = Number(roomSettings.questionCount || 10);
        const finalQuestions = filteredQuestions.slice(0, count);

        if (!finalQuestions.length) {
          throw new Error(
            "Firestore-ში აქტიური კითხვები არ მოიძებნა. ჯერ ატვირთე კითხვები questions collection-ში."
          );
        }

        setQuestions(finalQuestions);
      } catch (error) {
        console.error("LOAD QUESTIONS ERROR:", error);
        setQuestionsError(error.message || "კითხვების ჩატვირთვა ვერ მოხერხდა.");
      } finally {
        setQuestionsLoading(false);
      }
    }

    loadQuestions();
  }, [lobbyData, roomSettings, selectedTeamId]);

  useEffect(() => {
    if (isAnswered || gameFinished || questionsLoading || !currentQuestion) {
      return;
    }

    if (timeLeft <= 0) {
      const correctAnswer = getMainAnswer(currentQuestion);

      setIsAnswered(true);

      setTeams((prevTeams) =>
        prevTeams.map((team) => {
          if (String(team.id) !== String(selectedTeamId)) {
            return team;
          }

          return {
            ...team,
            streak: 0,
            lastPoints: 0,
          };
        })
      );

      setFeedback({
        type: "time",
        title: "დრო ამოიწურა",
        teamName: selectedTeam?.name || "გუნდი",
        text: correctAnswer ? `სწორი პასუხი იყო: ${correctAnswer}` : "სწორი პასუხი ვერ მოიძებნა.",
        points: 0,
        explanation: currentQuestion.explanation || "",
      });

      return;
    }

    const timer = setTimeout(() => {
      setTimeLeft((prev) => prev - 1);
    }, 1000);

    return () => clearTimeout(timer);
  }, [
    timeLeft,
    isAnswered,
    gameFinished,
    questionsLoading,
    currentQuestion,
    selectedTeamId,
    selectedTeam,
  ]);

  function checkAnswer() {
    if (!answer.trim() || isAnswered || !currentQuestion) {
      return;
    }

    if (currentQuestion.checkMode === "manual") {
      setIsAnswered(true);

      setTeams((prevTeams) =>
        prevTeams.map((team) => {
          if (String(team.id) !== String(selectedTeamId)) {
            return team;
          }

          return {
            ...team,
            lastPoints: 0,
          };
        })
      );

      setFeedback({
        type: "manual",
        title: "ხელით შესამოწმებელია",
        teamName: selectedTeam?.name || "გუნდი",
        text: "ამ კითხვაზე პასუხი ხელით უნდა შეფასდეს.",
        points: 0,
        explanation: getMainAnswer(currentQuestion)
          ? `სავარაუდო სწორი პასუხი: ${getMainAnswer(currentQuestion)}`
          : "",
      });

      return;
    }

    const userAnswer = normalizeAnswer(answer);
    const acceptedAnswers = getAcceptedAnswers(currentQuestion);

    const isCorrect = acceptedAnswers.some((item) => {
      return normalizeAnswer(String(item)) === userAnswer;
    });

    const correctAnswer = getMainAnswer(currentQuestion);

    setIsAnswered(true);

    if (isCorrect) {
      const currentTeamStreak = selectedTeam?.streak || 0;
      const nextStreak = currentTeamStreak + 1;

      const earnedPoints = calculateQuestionScore(
        timeLeft,
        QUESTION_TIME,
        nextStreak
      );

      setTeams((prevTeams) =>
        prevTeams.map((team) => {
          if (String(team.id) !== String(selectedTeamId)) {
            return team;
          }

          return {
            ...team,
            score: team.score + earnedPoints,
            correct: team.correct + 1,
            streak: nextStreak,
            bestStreak: Math.max(team.bestStreak, nextStreak),
            lastPoints: earnedPoints,
          };
        })
      );

      setFeedback({
        type: "correct",
        title: "სწორია!",
        teamName: selectedTeam?.name || "გუნდი",
        text: correctAnswer ? `პასუხი: ${correctAnswer}` : "პასუხი სწორია.",
        points: earnedPoints,
        explanation: currentQuestion.explanation || "",
      });
    } else {
      setTeams((prevTeams) =>
        prevTeams.map((team) => {
          if (String(team.id) !== String(selectedTeamId)) {
            return team;
          }

          return {
            ...team,
            streak: 0,
            lastPoints: 0,
          };
        })
      );

      setFeedback({
        type: "wrong",
        title: "არასწორია",
        teamName: selectedTeam?.name || "გუნდი",
        text: correctAnswer ? `სწორი პასუხი იყო: ${correctAnswer}` : "სწორი პასუხი ვერ მოიძებნა.",
        points: 0,
        explanation: currentQuestion.explanation || "",
      });
    }
  }

  function goToNextQuestion() {
    const nextIndex = currentIndex + 1;

    if (nextIndex >= questions.length) {
      setGameFinished(true);
      return;
    }

    setCurrentIndex(nextIndex);
    setTimeLeft(QUESTION_TIME);
    setAnswer("");
    setIsAnswered(false);
    setFeedback(null);
  }

  function restartGame() {
    setCurrentIndex(0);
    setTimeLeft(QUESTION_TIME);
    setAnswer("");
    setTeams(initialTeams);
    setSelectedTeamId(initialTeams[0]?.id || 1);
    setIsAnswered(false);
    setFeedback(null);
    setGameFinished(false);
  }

  if (questionsLoading) {
    return (
      <main className="game-page">
        <section className="game-shell">
          <div className="finish-card">
            <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
            <p className="finish-label">კითხვები იტვირთება</p>
            <h1>გთხოვ მოიცადე...</h1>
            <p>Firestore-დან ვტვირთავთ თამაშის კითხვებს.</p>
          </div>
        </section>
      </main>
    );
  }

  if (questionsError) {
    return (
      <main className="game-page">
        <section className="game-shell">
          <div className="finish-card">
            <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
            <p className="finish-label">შეცდომა</p>
            <h1>კითხვები ვერ ჩაიტვირთა</h1>
            <p>{questionsError}</p>

            <div className="finish-actions">
              <Link to="/dashboard">Dashboard</Link>
              <Link to="/">მთავარი გვერდი</Link>
            </div>
          </div>
        </section>
      </main>
    );
  }

  if (!currentQuestion) {
    return (
      <main className="game-page">
        <section className="game-shell">
          <div className="finish-card">
            <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
            <p className="finish-label">კითხვები არ არის</p>
            <h1>თამაში ვერ დაიწყო</h1>
            <p>ამ თამაშისთვის კითხვა ვერ მოიძებნა.</p>

            <div className="finish-actions">
              <Link to="/dashboard">Dashboard</Link>
              <Link to="/">მთავარი გვერდი</Link>
            </div>
          </div>
        </section>
      </main>
    );
  }

  if (gameFinished) {
    return (
      <main className="game-page">
        <section className="game-shell">
          <div className="finish-card">
            <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />

            <p className="finish-label">თამაში დასრულდა</p>

            <h1>გამარჯვებულია {sortedTeams[0]?.name}</h1>

            <p>
              საბოლოო ქულა: {sortedTeams[0]?.score.toLocaleString()} ქულა
              <br />
              სწორი პასუხები: {sortedTeams[0]?.correct}/{questions.length}
            </p>

            <div className="final-leaderboard">
              {sortedTeams.map((team, index) => (
                <div className="final-team-row" key={team.id}>
                  <span>#{index + 1}</span>
                  <strong>{team.name}</strong>
                  <em>{team.score.toLocaleString()} ქულა</em>
                </div>
              ))}
            </div>

            <div className="finish-actions">
              <button type="button" onClick={restartGame}>
                თავიდან თამაში
              </button>

              <Link to="/">მთავარი გვერდი</Link>
            </div>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="game-page">
      <section className="game-shell">
        <div className="game-header">
          <div>
            <p>{roomSettings.roomName || "სატესტო თამაში"}</p>
            <h1>რაუნდი {currentIndex + 1}</h1>
          </div>

          <div className={timeLeft <= 10 ? "timer-box danger" : "timer-box"}>
            {timeLeft}
          </div>
        </div>

        <div className="question-box">
          <span>კითხვა #{currentIndex + 1}</span>
          <h2>{getQuestionText(currentQuestion)}</h2>
        </div>

        <div className="team-answer-row">
          <label>რომელი გუნდი პასუხობს?</label>

          <select
            value={selectedTeamId}
            onChange={(event) => setSelectedTeamId(event.target.value)}
            disabled={isAnswered}
          >
            {teams.map((team) => (
              <option value={team.id} key={team.id}>
                {team.name}
              </option>
            ))}
          </select>
        </div>

        <div className="answer-panel">
          <input
            value={answer}
            onChange={(event) => setAnswer(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                checkAnswer();
              }
            }}
            disabled={isAnswered}
            placeholder="ჩაწერე პასუხი..."
          />

          <button type="button" onClick={checkAnswer} disabled={isAnswered}>
            პასუხის გაგზავნა
          </button>
        </div>

        {feedback && (
          <div className={`feedback-card ${feedback.type}`}>
            <h3>{feedback.title}</h3>

            <div className="feedback-team-name">{feedback.teamName}</div>

            <div className="points-earned">
              +{feedback.points.toLocaleString()} ქულა
            </div>

            <p>{feedback.text}</p>

            {feedback.explanation && <small>{feedback.explanation}</small>}

            <button type="button" onClick={goToNextQuestion}>
              {currentIndex + 1 === questions.length
                ? "შედეგის ნახვა"
                : "შემდეგი კითხვა"}
            </button>
          </div>
        )}

        <div className="score-panel">
          <div>
            <strong>{selectedTeam?.score?.toLocaleString() || 0}</strong>
            <span>არჩეული გუნდის ქულა</span>
          </div>

          <div>
            <strong>{selectedTeam?.streak || 0}</strong>
            <span>სერია</span>
          </div>

          <div>
            <strong>{selectedTeam?.lastPoints?.toLocaleString() || 0}</strong>
            <span>ბოლო ქულა</span>
          </div>

          <div>
            <strong>
              {currentIndex + 1}/{questions.length}
            </strong>
            <span>კითხვა</span>
          </div>
        </div>

        <section className="team-scoreboard">
          <div className="team-scoreboard-title">
            <p>Live Scoreboard</p>
            <h2>გუნდების ქულები</h2>
          </div>

          <div className="team-score-list">
            {sortedTeams.map((team, index) => (
              <div className="team-score-card" key={team.id}>
                <span>#{index + 1}</span>

                <div>
                  <h3>{team.name}</h3>
                  <p>
                    სწორი: {team.correct} · სერია: {team.streak} · საუკეთესო:{" "}
                    {team.bestStreak}
                  </p>
                </div>

                <strong>{team.score.toLocaleString()}</strong>
              </div>
            ))}
          </div>
        </section>

        <Link to="/" className="game-back">
          ← მთავარ გვერდზე დაბრუნება
        </Link>
      </section>
    </main>
  );
}

export default Game;

