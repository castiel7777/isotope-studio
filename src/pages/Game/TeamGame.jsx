import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import GamePausedOverlay from "../../components/game/GamePausedOverlay.jsx";
import GameStoppedOverlay from "../../components/game/GameStoppedOverlay.jsx";
import {
  GAME_PHASES,
  ROOM_STATUSES,
  calculateTextScore
} from "../../config/gameConfig.js";
import {
  advanceTeamAfterHostDecision,
  advanceTeamTextQuestion,
  getPhotoAnswerKey,
  getTeamScoreKey,
  recoverTeamProgress,
  ROOM_PHASES,
  submitPhotoAnswer,
  updateTeamTextAnswer
} from "../../firebase/gameService.js";
import { listenToRoom } from "../../firebase/roomService.js";
import { normalizeAnswer } from "../../utils/normalizeAnswer.js";
import { flattenTeamQuestionSet } from "../../utils/questionPicker.js";

import "./TeamGame.css";

const DEFAULT_QUESTION_TIME = 60;
const AUTO_ADVANCE_DELAY_MS = 2500;

const CAPTAIN_ONLY_PHASES = new Set([
  GAME_PHASES.TEXT,
  GAME_PHASES.PHOTO,
  GAME_PHASES.RISK,
  GAME_PHASES.HINTS,
  GAME_PHASES.BLITZ
]);

const COMING_SOON_PHASES = new Set([
  GAME_PHASES.TRUE_FALSE,
  GAME_PHASES.MULTIPLE_CHOICE,
  GAME_PHASES.BLITZ,
  GAME_PHASES.RISK,
  GAME_PHASES.HINTS
]);

function readLocalStorageJson(key) {
  const raw = localStorage.getItem(key);

  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function getTeamScopedValue(map, teamId) {
  if (!map || typeof map !== "object") {
    return null;
  }

  const direct = map[String(teamId)];
  if (direct !== undefined) {
    return direct;
  }

  const legacy = map[`team_${String(teamId)}`];
  if (legacy !== undefined) {
    return legacy;
  }

  return null;
}

function normalizeTeamId(teamId) {
  const raw = String(teamId || "").trim();

  if (raw.startsWith("team_")) {
    return raw.replace("team_", "");
  }

  return raw;
}

function getTeamQuestionSetFromRoom(roomData, teamId) {
  const scopedTeamId = normalizeTeamId(teamId);
  const mapped = roomData?.teamQuestionSets || {};

  return (
    getTeamScopedValue(mapped, scopedTeamId) ||
    mapped[Number(scopedTeamId)] ||
    null
  );
}

function normalizeRoomPhase(rawPhase) {
  const phase = String(rawPhase || GAME_PHASES.TEXT);

  if (
    phase === ROOM_PHASES.PHOTO_LOCATION ||
    phase === ROOM_PHASES.PHOTO_EVENT ||
    phase === ROOM_PHASES.PHOTO_PERSON
  ) {
    return GAME_PHASES.PHOTO;
  }

  if (phase === ROOM_PHASES.WAITING_PHOTO_READY) {
    return GAME_PHASES.TEXT;
  }

  if (Object.values(GAME_PHASES).includes(phase)) {
    return phase;
  }

  return GAME_PHASES.TEXT;
}

function normalizeGameStatus(roomData) {
  const explicit = String(roomData?.gameStatus || "").toLowerCase();

  if (explicit) {
    if (explicit === "running" || explicit === "playing" || explicit === "started") {
      return "playing";
    }

    return explicit;
  }

  if (roomData?.status === ROOM_STATUSES.PAUSED) {
    return "paused";
  }

  if (roomData?.status === ROOM_STATUSES.STOPPED) {
    return "stopped";
  }

  if (roomData?.status === ROOM_STATUSES.FINISHED) {
    return "finished";
  }

  if (roomData?.status === ROOM_STATUSES.STARTED || roomData?.status === "playing") {
    return "playing";
  }

  return "lobby";
}

function isTeamTextStageDone(progress) {
  if (!progress || typeof progress !== "object") {
    return false;
  }

  if (progress.finished) {
    return true;
  }

  if (
    progress.isReadyForNextPhase ||
    progress.textDone ||
    progress.textCompleted ||
    progress.waitingForPhotoRounds
  ) {
    return true;
  }

  const totalTextQuestions = Number(progress.totalTextQuestions || 0);
  const completedCount = Number(
    progress.textCompletedCount ?? progress.textAnsweredCount ?? 0
  );

  if (totalTextQuestions > 0 && completedCount >= totalTextQuestions) {
    return true;
  }

  return false;
}

function TeamGame() {
  const { roomCode, teamId } = useParams();
  const navigate = useNavigate();

  const currentRoomCode = String(roomCode || "").toUpperCase();
  const currentTeamId = normalizeTeamId(teamId);
  const scoreKey = getTeamScoreKey(currentTeamId);

  const [roomData, setRoomData] = useState(null);
  const [roomLoading, setRoomLoading] = useState(true);
  const [roomError, setRoomError] = useState("");

  const [currentIndex, setCurrentIndex] = useState(0);
  const [timeLeft, setTimeLeft] = useState(DEFAULT_QUESTION_TIME);
  const [answer, setAnswer] = useState("");
  const [isAnswered, setIsAnswered] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const [photoAnswer, setPhotoAnswer] = useState("");
  const [isSubmittingPhoto, setIsSubmittingPhoto] = useState(false);
  const [pendingPhotoSubmission, setPendingPhotoSubmission] = useState(null);
  const [photoJudgedFeedback, setPhotoJudgedFeedback] = useState(null);
  const [isRecoveringProgress, setIsRecoveringProgress] = useState(false);

  const textAutoAdvanceTimeoutRef = useRef(null);
  const photoResultTimeoutRef = useRef(null);
  const lastTextAutoAdvanceKeyRef = useRef("");
  const lastRecoveryKeyRef = useRef("");

  const localPlayer = useMemo(() => readLocalStorageJson("vsr_player"), []);
  const localPlayerId = String(
    localPlayer?.playerId ||
      localPlayer?.id ||
      localStorage.getItem("vsr_player_id") ||
      ""
  );

  useEffect(() => {
    if (!currentRoomCode) {
      setRoomLoading(false);
      setRoomError("ოთახის კოდი არასწორია.");
      return;
    }

    setRoomLoading(true);
    setRoomError("");

    const unsubscribe = listenToRoom(
      currentRoomCode,
      (data) => {
        if (!data) {
          setRoomError("ოთახი ვერ მოიძებნა.");
          setRoomData(null);
          setRoomLoading(false);
          return;
        }

        setRoomData(data);
        setRoomLoading(false);
      },
      (error) => {
        console.error("TEAM ROOM LISTENER ERROR:", error);
        setRoomError("ოთახის მონაცემები ვერ ჩაიტვირთა.");
        setRoomLoading(false);
      }
    );

    return () => {
      if (typeof unsubscribe === "function") {
        unsubscribe();
      }
    };
  }, [currentRoomCode]);

  useEffect(() => {
    setPendingPhotoSubmission(null);
    setPhotoJudgedFeedback(null);
    setIsRecoveringProgress(false);
    lastRecoveryKeyRef.current = "";
  }, [currentRoomCode, currentTeamId]);

  useEffect(() => {
    return () => {
      if (textAutoAdvanceTimeoutRef.current) {
        clearTimeout(textAutoAdvanceTimeoutRef.current);
      }

      if (photoResultTimeoutRef.current) {
        clearTimeout(photoResultTimeoutRef.current);
      }
    };
  }, []);

  const activeTeams = useMemo(() => {
    if (!roomData) {
      return [];
    }

    if (Array.isArray(roomData.activeTeams) && roomData.activeTeams.length > 0) {
      return roomData.activeTeams;
    }

    const fallbackTeams = (roomData.teams || []).filter((team) => (team.players || []).length > 0);

    if (fallbackTeams.length > 0) {
      return fallbackTeams;
    }

    return Object.keys(roomData.teamProgress || {}).map((key) => {
      const teamId = key.startsWith("team_") ? key.replace("team_", "") : key;
      const progress = getTeamScopedValue(roomData.teamProgress, teamId) || {};
      return {
        id: teamId,
        teamId,
        name: progress.teamName || `გუნდი ${teamId}`,
        players: [],
        captainPlayerId: progress.captainPlayerId || ""
      };
    });
  }, [roomData]);

  const team = useMemo(() => {
    return activeTeams.find((item) => normalizeTeamId(item.id || item.teamId) === currentTeamId);
  }, [activeTeams, currentTeamId]);

  const captainPlayerId = String(
    team?.captainPlayerId ||
      (team?.players || []).find((player) => player?.isCaptain)?.playerId ||
      (team?.players || []).find((player) => player?.isCaptain)?.id ||
      ""
  );

  const isCaptain = Boolean(
    localPlayerId &&
      captainPlayerId &&
      String(localPlayerId) === String(captainPlayerId)
  );

  const teamQuestionSet = useMemo(() => {
    return getTeamQuestionSetFromRoom(roomData, currentTeamId);
  }, [roomData, currentTeamId]);

  const textQuestions = useMemo(() => {
    return flattenTeamQuestionSet(teamQuestionSet);
  }, [teamQuestionSet]);

  const teamProgress = getTeamScopedValue(roomData?.teamProgress, currentTeamId) || null;
  const teamScore = Number(
    getTeamScopedValue(roomData?.scores, currentTeamId) ??
      teamProgress?.score ??
      team?.score ??
      0
  );

  const roomPhase = normalizeRoomPhase(roomData?.gamePhase || roomData?.phase);
  const roomGameStatus = normalizeGameStatus(roomData);
  const roomStatus = String(roomData?.status || "").toLowerCase();
  const roomFinished = Boolean(
    roomGameStatus === "finished" ||
      roomStatus === ROOM_STATUSES.FINISHED ||
      roomPhase === GAME_PHASES.FINISHED
  );
  const roomIsStarted = (
    roomStatus === ROOM_STATUSES.STARTED ||
    roomStatus === ROOM_STATUSES.PAUSED ||
    roomStatus === ROOM_STATUSES.STOPPED ||
    roomStatus === ROOM_STATUSES.FINISHED ||
    roomGameStatus === "playing" ||
    roomGameStatus === "paused" ||
    roomGameStatus === "stopped" ||
    roomGameStatus === "finished"
  );

  const canPlay = roomGameStatus === "playing";
  const isPaused = roomGameStatus === "paused";
  const isStopped = roomGameStatus === "stopped";

  const canCurrentPlayerAnswer = canPlay && (
    !CAPTAIN_ONLY_PHASES.has(roomPhase) || isCaptain || !captainPlayerId
  );

  const questionTime = Number(roomData?.questionTime || DEFAULT_QUESTION_TIME);

  useEffect(() => {
    if (!roomData || !roomIsStarted) {
      return;
    }

    if (!team || !teamQuestionSet || teamProgress || isRecoveringProgress) {
      return;
    }

    const recoveryKey = `${currentRoomCode}:${currentTeamId}`;
    if (lastRecoveryKeyRef.current === recoveryKey) {
      return;
    }

    lastRecoveryKeyRef.current = recoveryKey;
    setIsRecoveringProgress(true);

    recoverTeamProgress({
      roomCode: currentRoomCode,
      teamId: currentTeamId
    })
      .catch((error) => {
        console.error("TEAM PROGRESS RECOVERY ERROR:", {
          roomCode: currentRoomCode,
          teamId: currentTeamId,
          error
        });
      })
      .finally(() => {
        setIsRecoveringProgress(false);
      });
  }, [
    roomData,
    roomIsStarted,
    team,
    teamQuestionSet,
    teamProgress,
    isRecoveringProgress,
    currentRoomCode,
    currentTeamId
  ]);

  useEffect(() => {
    if (canPlay) {
      return;
    }

    if (textAutoAdvanceTimeoutRef.current) {
      clearTimeout(textAutoAdvanceTimeoutRef.current);
      textAutoAdvanceTimeoutRef.current = null;
    }

    lastTextAutoAdvanceKeyRef.current = "";
  }, [canPlay]);

  const isPhotoPhase = roomPhase === GAME_PHASES.PHOTO;
  const isTextRoundDone = isTeamTextStageDone(teamProgress);

  const textQuestionCount = textQuestions.length;
  const resolvedTextIndex = Number(
    teamProgress?.currentTextIndex ??
      teamProgress?.currentQuestionIndex ??
      currentIndex
  );
  const safeTextIndex = Number.isFinite(resolvedTextIndex)
    ? Math.max(0, resolvedTextIndex)
    : 0;
  const currentQuestion = textQuestions[safeTextIndex] || null;

  const photoRoundIndex = Number(
    roomData?.currentPhotoRound ??
      roomData?.currentPhotoRoundIndex ??
      teamProgress?.currentPhotoRoundIndex ??
      teamProgress?.photoRoundIndex ??
      0
  );

  const photoQuestionIndex = Number(
    roomData?.currentPhotoQuestionIndex ??
      roomData?.currentPhotoQuestionIndexLegacy ??
      teamProgress?.currentPhotoQuestionIndex ??
      teamProgress?.photoQuestionIndex ??
      0
  );

  const teamPhotoRounds = Array.isArray(teamQuestionSet?.photoRounds)
    ? teamQuestionSet.photoRounds
    : [];

  const photoRound =
    teamPhotoRounds[photoRoundIndex] ||
    (Array.isArray(roomData?.photoRounds) ? roomData.photoRounds[photoRoundIndex] : null);

  const currentPhotoQuestion = Array.isArray(photoRound?.questions)
    ? photoRound.questions[photoQuestionIndex]
    : null;

  const photoAnswerKey = getPhotoAnswerKey(photoRoundIndex, photoQuestionIndex);
  const questionSubmissions = (roomData?.photoSubmissions || roomData?.photoAnswers || {})[photoAnswerKey] || {};
  const myPhotoAnswer =
    questionSubmissions[scoreKey] ||
    questionSubmissions[currentTeamId] ||
    questionSubmissions[`team_${currentTeamId}`] ||
    null;

  const submitted = Boolean(myPhotoAnswer?.submittedAt || teamProgress?.waitingForHost);
  const judged = Boolean(
    myPhotoAnswer?.status === "resolved" ||
      myPhotoAnswer?.resolvedAt ||
      myPhotoAnswer?.judged
  );
  const isCorrectJudged =
    myPhotoAnswer?.result
      ? myPhotoAnswer.result === "correct"
      : Boolean(myPhotoAnswer?.isCorrect || Number(myPhotoAnswer?.pointsAwarded || 0) > 0);
  const isGameDataReady = Boolean(teamProgress && teamQuestionSet);
  const isWaitingForOtherTeamsAfterText = Boolean(
    roomPhase === GAME_PHASES.TEXT &&
      !roomFinished &&
      isTextRoundDone &&
      activeTeams.some((candidateTeam) => {
        const candidateTeamId = normalizeTeamId(
          candidateTeam?.id || candidateTeam?.teamId
        );

        if (!candidateTeamId || candidateTeamId === currentTeamId) {
          return false;
        }

        const candidateProgress = getTeamScopedValue(
          roomData?.teamProgress,
          candidateTeamId
        );

        return !isTeamTextStageDone(candidateProgress);
      })
  );

  const isShowingPhotoJudgedFeedback = Boolean(photoJudgedFeedback);

  const photoFeedbackAutoText =
    roomPhase === GAME_PHASES.FINISHED
      ? "შედეგების გვერდი ჩაირთვება..."
      : "შემდეგი კითხვა ჩაირთვება...";

  useEffect(() => {
    if (!roomData || !roomFinished) {
      return;
    }

    navigate(`/results/${currentRoomCode}`, { replace: true });
  }, [roomData, roomFinished, currentRoomCode, navigate]);

  useEffect(() => {
    const firestoreIndex = Number(
      teamProgress?.currentTextIndex ?? teamProgress?.currentQuestionIndex ?? 0
    );

    if (!Number.isFinite(firestoreIndex) || textQuestionCount === 0) {
      return;
    }

    if (firestoreIndex >= 0 && firestoreIndex < textQuestionCount && firestoreIndex !== currentIndex) {
      setCurrentIndex(firestoreIndex);
      setTimeLeft(questionTime);
      setAnswer("");
      setIsAnswered(false);
      setFeedback(null);
    }
  }, [teamProgress, textQuestionCount, currentIndex, questionTime]);

  useEffect(() => {
    if (!currentQuestion || roomPhase !== GAME_PHASES.TEXT || isAnswered || isTextRoundDone || !canPlay) {
      return;
    }

    if (timeLeft <= 0) {
      const answeredCount = safeTextIndex + 1;

      setIsAnswered(true);

      const timeoutFeedback = {
        type: "time",
        title: "დრო ამოიწურა",
        text: `სწორი პასუხი იყო: ${currentQuestion.answer}`,
        points: 0,
        explanation: currentQuestion.explanation || ""
      };

      setFeedback(timeoutFeedback);

      if (!isCaptain) {
        return;
      }

      updateTeamTextAnswer({
        roomCode: currentRoomCode,
        teamId: currentTeamId,
        answer: "",
        isCorrect: false,
        earnedPoints: 0,
        questionIndex: safeTextIndex,
        answeredCount,
        textTotalCount: textQuestionCount,
        feedbackTitle: timeoutFeedback.title,
        feedbackText: timeoutFeedback.text
      }).catch((error) => {
        console.error("TEXT TIMEOUT SYNC ERROR:", error);
      });

      return;
    }

    const timer = setTimeout(() => {
      setTimeLeft((prev) => prev - 1);
    }, 1000);

    return () => clearTimeout(timer);
  }, [
    roomPhase,
    timeLeft,
    isAnswered,
    currentQuestion,
    safeTextIndex,
    textQuestionCount,
    currentRoomCode,
    currentTeamId,
    isTextRoundDone,
    canPlay,
    isCaptain
  ]);

  useEffect(() => {
    if (roomPhase !== GAME_PHASES.TEXT) {
      setIsAnswered(false);
      setFeedback(null);
      setAnswer("");
      setTimeLeft(questionTime);
    }
  }, [roomPhase, questionTime]);

  async function goToNextTextQuestion() {
    if (!canCurrentPlayerAnswer) {
      return;
    }

    const nextIndex = safeTextIndex + 1;

    if (nextIndex >= textQuestionCount) {
      setFeedback(null);
      setAnswer("");
      setIsAnswered(false);
      return;
    }

    setCurrentIndex(nextIndex);
    setTimeLeft(questionTime);
    setAnswer("");
    setIsAnswered(false);
    setFeedback(null);

    try {
      await advanceTeamTextQuestion({
        roomCode: currentRoomCode,
        teamId: currentTeamId,
        nextQuestionIndex: nextIndex
      });
    } catch (error) {
      console.error("TEXT NEXT SYNC ERROR:", error);
    }
  }

  useEffect(() => {
    if (roomPhase !== GAME_PHASES.TEXT || !feedback || !isAnswered || !canPlay || !isCaptain) {
      return;
    }

    if (safeTextIndex + 1 >= textQuestionCount) {
      return;
    }

    const autoAdvanceKey = `${currentRoomCode}:${currentTeamId}:${safeTextIndex}:${feedback.type}:${feedback.points}`;

    if (lastTextAutoAdvanceKeyRef.current === autoAdvanceKey) {
      return;
    }

    lastTextAutoAdvanceKeyRef.current = autoAdvanceKey;

    if (textAutoAdvanceTimeoutRef.current) {
      clearTimeout(textAutoAdvanceTimeoutRef.current);
    }

    textAutoAdvanceTimeoutRef.current = setTimeout(() => {
      goToNextTextQuestion();
    }, AUTO_ADVANCE_DELAY_MS);

    return () => {
      if (textAutoAdvanceTimeoutRef.current) {
        clearTimeout(textAutoAdvanceTimeoutRef.current);
        textAutoAdvanceTimeoutRef.current = null;
      }
    };
  }, [
    roomPhase,
    feedback,
    isAnswered,
    currentRoomCode,
    currentTeamId,
    safeTextIndex,
    textQuestionCount,
    canPlay,
    isCaptain
  ]);

  useEffect(() => {
    if (!pendingPhotoSubmission || !roomData) {
      return;
    }

    const judgedAnswer =
      (roomData?.photoSubmissions || roomData?.photoAnswers || {})?.[pendingPhotoSubmission.answerKey]?.[currentTeamId] ||
      (roomData?.photoSubmissions || roomData?.photoAnswers || {})?.[pendingPhotoSubmission.answerKey]?.[`team_${currentTeamId}`] ||
      null;

    if (!judgedAnswer) {
      return;
    }

    const isResolved = judgedAnswer.status === "resolved" || judgedAnswer.resolvedAt || judgedAnswer.judged;

    if (!isResolved) {
      return;
    }

    const points = Number(judgedAnswer.pointsAwarded ?? judgedAnswer.awardedPoints ?? 0);
    const isCorrect = judgedAnswer.result
      ? judgedAnswer.result === "correct"
      : Boolean(judgedAnswer.isCorrect || points > 0);

    setPhotoJudgedFeedback({
      ...pendingPhotoSubmission,
      isCorrect,
      awardedPoints: points
    });

    setPendingPhotoSubmission(null);
  }, [pendingPhotoSubmission, roomData, currentTeamId]);

  useEffect(() => {
    if (!photoJudgedFeedback || !canPlay) {
      return;
    }

    if (photoResultTimeoutRef.current) {
      clearTimeout(photoResultTimeoutRef.current);
    }

    photoResultTimeoutRef.current = setTimeout(() => {
      setPhotoJudgedFeedback(null);

      if (isCaptain) {
        advanceTeamAfterHostDecision({
          roomCode: currentRoomCode,
          teamId: currentTeamId
        }).catch((error) => {
          console.error("PHOTO FEEDBACK ADVANCE ERROR:", error);
        });
      }
    }, AUTO_ADVANCE_DELAY_MS);

    return () => {
      if (photoResultTimeoutRef.current) {
        clearTimeout(photoResultTimeoutRef.current);
        photoResultTimeoutRef.current = null;
      }
    };
  }, [photoJudgedFeedback, currentRoomCode, currentTeamId, canPlay, isCaptain]);

  async function saveTextAnswerResult({
    userAnswer,
    isCorrect,
    earnedPoints,
    feedbackTitle,
    feedbackText,
    feedbackType,
    explanation
  }) {
    const answeredCount = safeTextIndex + 1;

    setFeedback({
      type: feedbackType,
      title: feedbackTitle,
      text: feedbackText,
      points: earnedPoints,
      explanation: explanation || ""
    });

    if (!isCaptain) {
      return;
    }

    await updateTeamTextAnswer({
      roomCode: currentRoomCode,
      teamId: currentTeamId,
      answer: String(userAnswer || "").trim(),
      isCorrect,
      earnedPoints,
      questionIndex: safeTextIndex,
      answeredCount,
      textTotalCount: textQuestionCount,
      feedbackTitle,
      feedbackText
    });
  }

  async function checkTextAnswer() {
    if (!canCurrentPlayerAnswer || !answer.trim() || isAnswered || !currentQuestion) {
      return;
    }

    setIsAnswered(true);

    if (currentQuestion.checkMode === "manual") {
      try {
        await saveTextAnswerResult({
          userAnswer: answer,
          isCorrect: false,
          earnedPoints: 0,
          feedbackType: "manual",
          feedbackTitle: "ხელით შესამოწმებელია",
          feedbackText: "ამ კითხვაზე პასუხი ხელით უნდა შეფასდეს.",
          explanation: currentQuestion.correctAnswer
            ? `სავარაუდო სწორი პასუხი: ${currentQuestion.correctAnswer}`
            : ""
        });
      } catch (error) {
        console.error("TEXT MANUAL SYNC ERROR:", error);
      }

      return;
    }

    const userAnswer = normalizeAnswer(answer);

    const acceptedAnswers = Array.isArray(currentQuestion.acceptedAnswers)
      ? currentQuestion.acceptedAnswers
      : [];

    const isCorrect = acceptedAnswers.some(
      (item) => normalizeAnswer(item) === userAnswer
    );

    if (isCorrect) {
      const earnedPoints = calculateTextScore({
        isCorrect: true,
        timeLeft,
        totalTime: questionTime
      });

      try {
        await saveTextAnswerResult({
          userAnswer: answer,
          isCorrect: true,
          earnedPoints,
          feedbackType: "correct",
          feedbackTitle: "სწორია!",
          feedbackText: `პასუხი: ${currentQuestion.answer}`,
          explanation: currentQuestion.explanation || ""
        });
      } catch (error) {
        console.error("TEXT SYNC ERROR:", error);
      }

      return;
    }

    try {
      await saveTextAnswerResult({
        userAnswer: answer,
        isCorrect: false,
        earnedPoints: 0,
        feedbackType: "wrong",
        feedbackTitle: "არასწორია",
        feedbackText: `სწორი პასუხი იყო: ${currentQuestion.answer}`,
        explanation: currentQuestion.explanation || ""
      });
    } catch (error) {
      console.error("TEXT SYNC ERROR:", error);
    }
  }

  async function handleSubmitPhotoAnswer() {
    if (!canCurrentPlayerAnswer) {
      return;
    }

    const cleanAnswer = photoAnswer.trim();

    if (!cleanAnswer || !currentPhotoQuestion || myPhotoAnswer?.submittedAt) {
      return;
    }

    setIsSubmittingPhoto(true);

    try {
      await submitPhotoAnswer({
        roomCode: currentRoomCode,
        teamId: currentTeamId,
        roundIndex: photoRoundIndex,
        questionIndex: photoQuestionIndex,
        answer: cleanAnswer,
        submittedBy: localPlayerId || null
      });

      setPendingPhotoSubmission({
        answerKey: getPhotoAnswerKey(photoRoundIndex, photoQuestionIndex),
        roundTitle: photoRound?.title || "ფოტო ეტაპი",
        questionLabel: `კითხვა ${photoQuestionIndex + 1}/${Array.isArray(photoRound?.questions) ? photoRound.questions.length : 0}`
      });

      setPhotoAnswer("");
    } catch (error) {
      console.error("PHOTO SUBMIT ERROR:", error);
    } finally {
      setIsSubmittingPhoto(false);
    }
  }

  if (roomLoading) {
    return (
      <main className="team-game-page">
        <section className="team-game-shell">
          <div className="team-missing-card">
            <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
            <h1>ოთახი იტვირთება</h1>
            <p>გთხოვ მოიცადე...</p>
          </div>
        </section>
      </main>
    );
  }

  if (roomError || !roomData) {
    return (
      <main className="team-game-page">
        <section className="team-game-shell">
          <div className="team-missing-card">
            <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
            <h1>თამაში ვერ მოიძებნა</h1>
            <p>{roomError || "ბმული არასწორია ან ოთახის თამაში ჯერ არ დაწყებულა."}</p>
            <div className="team-finish-actions">
              <Link to="/join-room">ოთახში შესვლა</Link>
              <Link to="/">მთავარ გვერდზე დაბრუნება</Link>
            </div>
          </div>
        </section>
      </main>
    );
  }

  if (!team) {
    return (
      <main className="team-game-page">
        <section className="team-game-shell">
          <div className="team-missing-card">
            <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
            <h1>გუნდი ვერ მოიძებნა</h1>
            <p>გადაამოწმე თამაშის ბმული ან გუნდის არჩევა.</p>
            <div className="team-finish-actions">
              <Link to="/join-room">ოთახში შესვლა</Link>
              <Link to="/">მთავარ გვერდზე დაბრუნება</Link>
            </div>
          </div>
        </section>
      </main>
    );
  }

  if (isStopped) {
    return <GameStoppedOverlay />;
  }

  if (isPaused) {
    return (
      <GamePausedOverlay
        title="თამაში დაპაუზებულია წამყვანის მიერ"
        description="დაელოდეთ წამყვანს"
      />
    );
  }

  if (!roomIsStarted && !isGameDataReady) {
    return (
      <main className="team-game-page">
        <section className="team-game-shell">
          <div className="team-missing-card">
            <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
            <h1>თამაში ჯერ არ დაწყებულა</h1>
            <p>დაელოდე მანამ სანამ წამყვანი დაიწყებს თამაშს.</p>
          </div>
        </section>
      </main>
    );
  }

  if (roomIsStarted && !isGameDataReady) {
    return (
      <main className="team-game-page">
        <section className="team-game-shell">
          <div className="team-missing-card">
            <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
            <h1>თამაშის მონაცემები არ არის სრული</h1>
            <p>
              {isRecoveringProgress
                ? "მონაცემები აღდგენის პროცესშია..."
                : "ჩაამოწმე Firestore სტრუქტურა: room.teamProgress და room.teamQuestionSets."}
            </p>
          </div>
        </section>
      </main>
    );
  }

  if (COMING_SOON_PHASES.has(roomPhase)) {
    return (
      <main className="team-game-page">
        <section className="team-game-shell">
          <div className="team-finish-card">
            <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
            <p className="finish-label">ეტაპი მზადდება</p>
            <h1>
              {roomPhase === GAME_PHASES.TRUE_FALSE && "მართალია / მცდარია"}
              {roomPhase === GAME_PHASES.MULTIPLE_CHOICE && "აირჩიე სწორი პასუხი"}
              {roomPhase === GAME_PHASES.BLITZ && "ბლიცი"}
              {roomPhase === GAME_PHASES.RISK && "რისკი"}
              {roomPhase === GAME_PHASES.HINTS && "მინიშნებები"}
            </h1>
            <div className="team-waiting-card">
              <h3>ეტაპი მალე დაემატება</h3>
              <p>
                {roomPhase === GAME_PHASES.TRUE_FALSE || roomPhase === GAME_PHASES.MULTIPLE_CHOICE
                  ? "ამ რეჟიმში ყველა მოთამაშე ინდივიდუალურად უპასუხებს."
                  : "ამ ეტაპზე პასუხს გუნდის კაპიტანი დააფიქსირებს."}
              </p>
            </div>
            {!isCaptain && CAPTAIN_ONLY_PHASES.has(roomPhase) ? (
              <div className="team-waiting-card">
                <h3>პასუხს აფიქსირებს გუნდის კაპიტანი</h3>
              </div>
            ) : null}
          </div>
        </section>
      </main>
    );
  }

  if (isPhotoPhase && currentPhotoQuestion) {
    const disablePhotoSubmit =
      submitted ||
      isSubmittingPhoto ||
      isShowingPhotoJudgedFeedback ||
      !canCurrentPlayerAnswer;
    const showPhotoAnswerPanel = !submitted && !judged && !isShowingPhotoJudgedFeedback;

    return (
      <main className="team-game-page team-game-page-active team-game-page-photo">
        <section className="team-game-shell team-game-shell-active team-game-shell-photo">
          <div className="team-active-hud">
            <strong>{team.name || `გუნდი ${currentTeamId}`}</strong>
            <span>{teamScore.toLocaleString()} ქულა</span>
            <span>
              ფოტო {photoQuestionIndex + 1}/{Array.isArray(photoRound?.questions) ? photoRound.questions.length : 0}
            </span>
          </div>

          {!isCaptain && CAPTAIN_ONLY_PHASES.has(roomPhase) && (
            <div className="team-waiting-card team-compact-message">
              <h3>პასუხს აფიქსირებს გუნდის კაპიტანი</h3>
            </div>
          )}

          <article className="team-question-card team-question-card-active team-photo-card">
            <h2>{currentPhotoQuestion.question}</h2>

            <div className="team-photo-grid">
              {currentPhotoQuestion.images?.map((imageUrl, index) => (
                <div className="team-photo-cell" key={`${currentPhotoQuestion.id}-${index}`}>
                  <img src={imageUrl} alt={`photo-${index + 1}`} />
                </div>
              ))}
            </div>
          </article>

          {showPhotoAnswerPanel ? (
            <div className="team-answer-panel photo-answer-panel team-answer-panel-active">
              <textarea
                value={photoAnswer}
                onChange={(event) => setPhotoAnswer(event.target.value)}
                placeholder="ჩაწერე გუნდის პასუხი..."
                disabled={disablePhotoSubmit}
              />

              <button
                type="button"
                onClick={handleSubmitPhotoAnswer}
                disabled={disablePhotoSubmit || !photoAnswer.trim()}
              >
                {isSubmittingPhoto ? "იგზავნება..." : "პასუხის გაგზავნა"}
              </button>
            </div>
          ) : null}

          {submitted && !judged && !isShowingPhotoJudgedFeedback && (
            <div className="team-waiting-card team-compact-message">
              <h3>პასუხი გაგზავნილია, დაელოდეთ წამყვანის გადაწყვეტილებას</h3>
              <p>გაგზავნილი პასუხი: {myPhotoAnswer?.answer || teamProgress?.submittedAnswer}</p>
            </div>
          )}

          {isShowingPhotoJudgedFeedback && (
            <div className={`team-feedback ${photoJudgedFeedback.isCorrect ? "correct" : "wrong"}`}>
              <h3>
                {photoJudgedFeedback.isCorrect
                  ? "სწორია — მიიღეთ ქულა"
                  : "არასწორია — ქულა არ დაგერიცხათ"}
              </h3>
              <div className="earned">
                +{Number(photoJudgedFeedback.awardedPoints || 0).toLocaleString()} ქულა
              </div>
              <small className="team-auto-next">{photoFeedbackAutoText}</small>
            </div>
          )}

          {!isShowingPhotoJudgedFeedback && judged && (
            <div className={`team-feedback ${isCorrectJudged ? "correct" : "wrong"}`}>
              <h3>{isCorrectJudged ? "სწორია — მიიღეთ ქულა" : "არასწორია — ქულა არ დაგერიცხათ"}</h3>
              <div className="earned">
                +{Number(myPhotoAnswer?.pointsAwarded ?? myPhotoAnswer?.awardedPoints ?? 0).toLocaleString()} ქულა
              </div>
            </div>
          )}
        </section>
      </main>
    );
  }

  if (isWaitingForOtherTeamsAfterText) {
    const teamCount = activeTeams.length;
    const waitingLabel = teamCount > 2
      ? "დაელოდეთ მოწინააღმდეგე გუნდებს"
      : "დაელოდეთ მოწინააღმდეგე გუნდს";

    return (
      <main className="team-game-page">
        <section className="team-game-shell">
          <div className="team-finish-card">
            <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />

            <p className="finish-label">ტექსტური ეტაპი დასრულებულია</p>
            <h1>{teamScore.toLocaleString()} ქულა</h1>

            <div className="team-waiting-card">
              <h3>{waitingLabel}</h3>
              <p>როცა ყველა გუნდი დაასრულებს ტექსტურ ეტაპს, ფოტო რაუნდი ავტომატურად დაიწყება.</p>
            </div>
          </div>
        </section>
      </main>
    );
  }

  if (roomPhase === GAME_PHASES.TEXT && !currentQuestion) {
    return (
      <main className="team-game-page">
        <section className="team-game-shell">
          <div className="team-missing-card">
            <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
            <h1>კითხვა ვერ მოიძებნა. გადაამოწმე თამაშის მონაცემები.</h1>
            <p>
              ტექსტური ინდექსი: {safeTextIndex + 1} / {Math.max(textQuestionCount, 0)}
            </p>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="team-game-page team-game-page-active team-game-page-text">
      <section className="team-game-shell team-game-shell-active team-game-shell-text">
        <div className="team-active-hud">
          <strong>{team.name || `გუნდი ${currentTeamId}`}</strong>
          <span>{teamScore.toLocaleString()} ქულა</span>
          <span>
            კითხვა {safeTextIndex + 1}/{textQuestionCount}
          </span>
          <span className={timeLeft <= 10 ? "team-hud-timer danger" : "team-hud-timer"}>
            {timeLeft}
          </span>
        </div>

        {!isCaptain && CAPTAIN_ONLY_PHASES.has(roomPhase) && (
          <div className="team-waiting-card team-compact-message">
            <h3>პასუხს აფიქსირებს გუნდის კაპიტანი</h3>
          </div>
        )}

        <div className="team-question-card team-question-card-active team-text-card">
          <h2>{currentQuestion?.question}</h2>
        </div>

        {!feedback ? (
          <div className="team-answer-panel team-answer-panel-active">
            <input
              value={answer}
              onChange={(event) => setAnswer(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  checkTextAnswer();
                }
              }}
              disabled={isAnswered || !canCurrentPlayerAnswer}
              placeholder={isCaptain ? "ჩაწერე პასუხი..." : "პასუხს აფიქსირებს გუნდის კაპიტანი"}
            />

            <button onClick={checkTextAnswer} disabled={isAnswered || !canCurrentPlayerAnswer}>
              პასუხის გაგზავნა
            </button>
          </div>
        ) : null}

        {feedback && (
          <div className={`team-feedback ${feedback.type}`}>
            <h3>{feedback.title}</h3>

            <div className="earned">+{Number(feedback.points || 0).toLocaleString()} ქულა</div>

            <p>{feedback.text}</p>
            <small>{feedback.explanation}</small>
            <small className="team-auto-next">
              {safeTextIndex + 1 === textQuestionCount
                ? "შემდეგი ეტაპი ჩაირთვება..."
                : "შემდეგი კითხვა ჩაირთვება..."}
            </small>
          </div>
        )}
      </section>
    </main>
  );
}

export default TeamGame;
