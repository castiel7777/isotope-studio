import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import ConfirmModal from "../../components/ui/ConfirmModal.jsx";
import { GAME_PHASES, ROOM_STATUSES } from "../../config/gameConfig.js";
import { useAuth } from "../../context/AuthContext.jsx";
import { getPhotoAnswerKey, judgePhotoRound, ROOM_PHASES } from "../../firebase/gameService.js";
import { listenToRoom, pauseGame, resumeGame, stopGame } from "../../firebase/roomService.js";

import "./HostGame.css";

function toTeamId(teamLike) {
  return String(teamLike?.id || teamLike?.teamId || "");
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

function getPhotoPhaseLabel(photoRound) {
  const key = String(photoRound?.key || "");

  if (key === ROOM_PHASES.PHOTO_LOCATION || key === "photo_location") {
    return "ფოტო ლოკაცია";
  }

  if (key === ROOM_PHASES.PHOTO_EVENT || key === "photo_event") {
    return "ფოტო მოვლენა";
  }

  if (key === ROOM_PHASES.PHOTO_PERSON || key === "photo_person") {
    return "ფოტო პიროვნება";
  }

  return "ფოტო ეტაპი";
}

function getPhaseLabel(phase, photoRound) {
  if (phase === GAME_PHASES.TEXT) {
    return "ტექსტური ეტაპი";
  }

  if (phase === GAME_PHASES.PHOTO) {
    return getPhotoPhaseLabel(photoRound);
  }

  if (phase === GAME_PHASES.FINISHED) {
    return "დასრულებული";
  }

  return phase || "უცნობი ეტაპი";
}

function getRoomStatusLabel(gameStatus) {
  const labels = {
    lobby: "ლობი",
    playing: "თამაშობს",
    paused: "დაპაუზებულია",
    stopped: "შეჩერებულია",
    finished: "დასრულებულია"
  };

  return labels[gameStatus] || gameStatus || "უცნობი";
}

function getTeamStatusLabel(progress = {}, roomGameStatus) {
  if (roomGameStatus === "paused") {
    return "დაპაუზებულია";
  }

  if (roomGameStatus === "stopped") {
    return "შეჩერებულია";
  }

  if (progress.finished || progress.status === "finished") {
    return "დასრულდა";
  }

  if (progress.waitingForHost) {
    return "ელოდება წამყვანს";
  }

  if (progress.status === "submitted") {
    return "პასუხი გაგზავნილია";
  }

  if (progress.waitingForTeams || progress.waiting) {
    return "ელოდება სხვა გუნდს";
  }

  if (progress.status === "playing" || progress.status === "answering") {
    return "თამაშობს";
  }

  return "მოლოდინი";
}

function HostGame() {
  const { roomCode } = useParams();
  const navigate = useNavigate();
  const { currentUser } = useAuth();

  const currentRoomCode = String(roomCode || "").toUpperCase();

  const [roomData, setRoomData] = useState(null);
  const [roomLoading, setRoomLoading] = useState(true);
  const [roomError, setRoomError] = useState("");

  const [isStopConfirmOpen, setIsStopConfirmOpen] = useState(false);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [isJudging, setIsJudging] = useState(false);
  const [selectedCorrectTeamIds, setSelectedCorrectTeamIds] = useState([]);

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
        console.error("HOST ROOM LISTENER ERROR:", error);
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

  const isHost = useMemo(() => {
    const hostId = String(roomData?.hostId || "");
    return hostId ? currentUser?.uid === hostId : Boolean(currentUser);
  }, [roomData, currentUser]);

  const roomPhase = normalizeRoomPhase(roomData?.gamePhase || roomData?.phase);
  const roomGameStatus = normalizeGameStatus(roomData);

  const currentRoomPhotoRoundIndex = Number(
    roomData?.currentPhotoRound ?? roomData?.currentPhotoRoundIndex ?? 0
  );
  const currentRoomPhotoQuestionIndex = Number(
    roomData?.currentPhotoQuestionIndex ?? roomData?.currentPhotoQuestionIndexLegacy ?? 0
  );
  const currentRoomPhotoRound = Array.isArray(roomData?.photoRounds)
    ? roomData.photoRounds[currentRoomPhotoRoundIndex]
    : null;
  const currentPhotoQuestion = Array.isArray(currentRoomPhotoRound?.questions)
    ? currentRoomPhotoRound.questions[currentRoomPhotoQuestionIndex]
    : null;
  const photoAnswerKey = getPhotoAnswerKey(currentRoomPhotoRoundIndex, currentRoomPhotoQuestionIndex);
  const photoAnswerMap = (roomData?.photoSubmissions || roomData?.photoAnswers || {})[photoAnswerKey] || {};

  const monitorTeams = useMemo(() => {
    if (!roomData) {
      return [];
    }

    const teamsArray = Array.isArray(roomData.teams) ? roomData.teams : [];
    const activeTeamsArray =
      Array.isArray(roomData.activeTeams) && roomData.activeTeams.length > 0
        ? roomData.activeTeams
        : teamsArray.filter((team) => (team.players || []).length > 0);

    const teamProgressMap = roomData.teamProgress || {};
    const teamIds = new Set();

    activeTeamsArray.forEach((team) => {
      const teamId = toTeamId(team);
      if (teamId) {
        teamIds.add(teamId);
      }
    });

    Object.keys(teamProgressMap).forEach((key) => {
      const cleanId = key.startsWith("team_") ? key.replace("team_", "") : key;
      if (cleanId) {
        teamIds.add(cleanId);
      }
    });

    return [...teamIds].map((teamId) => {
      const teamFromActive = activeTeamsArray.find((team) => toTeamId(team) === teamId);
      const teamFromAll = teamsArray.find((team) => toTeamId(team) === teamId);
      const team = teamFromActive || teamFromAll || {
        id: teamId,
        teamId,
        name: `გუნდი ${teamId}`,
        players: []
      };

      const progress = getTeamScopedValue(teamProgressMap, teamId) || {};
      const score = Number(
        getTeamScopedValue(roomData.scores, teamId) ??
          progress.score ??
          team.score ??
          0
      );
      const players = Array.isArray(team.players) ? team.players : [];
      const captainPlayerId = String(
        team.captainPlayerId ||
          players.find((player) => player?.isCaptain)?.playerId ||
          players.find((player) => player?.isCaptain)?.id ||
          ""
      );
      const textTotal = Number(progress.totalTextQuestions || 0);
      const currentTextIndex = Number(progress.currentTextIndex ?? progress.currentQuestionIndex ?? 0);
      const safeTextCurrent = textTotal > 0 ? Math.min(currentTextIndex + 1, textTotal) : 0;

      const teamPhotoRoundIndex = Number(
        progress.currentPhotoRoundIndex ?? progress.photoRoundIndex ?? currentRoomPhotoRoundIndex ?? 0
      );
      const teamPhotoQuestionIndex = Number(
        progress.currentPhotoQuestionIndex ?? progress.photoQuestionIndex ?? currentRoomPhotoQuestionIndex ?? 0
      );
      const teamPhotoRound = Array.isArray(roomData.photoRounds)
        ? roomData.photoRounds[teamPhotoRoundIndex]
        : null;

      return {
        teamId,
        name: String(team.name || `გუნდი ${teamId}`),
        score,
        players,
        captainPlayerId,
        progress,
        textTotal,
        safeTextCurrent,
        teamPhotoRoundIndex,
        teamPhotoQuestionIndex,
        teamPhotoRound
      };
    }).sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
  }, [roomData, currentRoomPhotoRoundIndex, currentRoomPhotoQuestionIndex]);

  const allSubmittedCurrentPhoto = useMemo(() => {
    if (roomPhase !== GAME_PHASES.PHOTO || monitorTeams.length === 0) {
      return false;
    }

    return monitorTeams.every((team) => {
      const submitted = photoAnswerMap[team.teamId] || photoAnswerMap[`team_${team.teamId}`];
      return Boolean(submitted?.submittedAt);
    });
  }, [roomPhase, monitorTeams, photoAnswerMap]);

  useEffect(() => {
    setSelectedCorrectTeamIds([]);
  }, [photoAnswerKey]);

  useEffect(() => {
    if (!roomData) {
      return;
    }

    if (roomGameStatus === "finished" || roomData.status === ROOM_STATUSES.FINISHED) {
      navigate(`/results/${currentRoomCode}`, { replace: true });
    }
  }, [roomData, roomGameStatus, currentRoomCode, navigate]);

  async function handlePause() {
    setIsUpdatingStatus(true);
    try {
      await pauseGame(currentRoomCode);
    } catch (error) {
      console.error("PAUSE GAME ERROR:", error);
    } finally {
      setIsUpdatingStatus(false);
    }
  }

  async function handleResume() {
    setIsUpdatingStatus(true);
    try {
      await resumeGame(currentRoomCode);
    } catch (error) {
      console.error("RESUME GAME ERROR:", error);
    } finally {
      setIsUpdatingStatus(false);
    }
  }

  async function handleStop() {
    setIsUpdatingStatus(true);
    try {
      await stopGame(currentRoomCode);
      setIsStopConfirmOpen(false);
    } catch (error) {
      console.error("STOP GAME ERROR:", error);
    } finally {
      setIsUpdatingStatus(false);
    }
  }

  function toggleTeamSelection(teamId) {
    setSelectedCorrectTeamIds((prev) => {
      if (prev.includes(teamId)) {
        return prev.filter((item) => item !== teamId);
      }
      return [...prev, teamId];
    });
  }

  async function handleJudge(correctTeamIds) {
    if (roomPhase !== GAME_PHASES.PHOTO || !currentPhotoQuestion) {
      return;
    }

    setIsJudging(true);
    try {
      await judgePhotoRound({
        roomCode: currentRoomCode,
        roundIndex: currentRoomPhotoRoundIndex,
        questionIndex: currentRoomPhotoQuestionIndex,
        correctTeamIds
      });
      setSelectedCorrectTeamIds([]);
    } catch (error) {
      console.error("PHOTO JUDGE ERROR:", error);
    } finally {
      setIsJudging(false);
    }
  }

  if (roomLoading) {
    return (
      <main className="host-game-page">
        <section className="host-game-card">
          <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
          <h1>ოთახი იტვირთება</h1>
          <p>გთხოვ მოიცადე...</p>
        </section>
      </main>
    );
  }

  if (roomError || !roomData || !currentRoomCode) {
    return (
      <main className="host-game-page">
        <section className="host-game-card">
          <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
          <h1>თამაში ვერ მოიძებნა</h1>
          <p>{roomError || "არასწორი ბმულია ან ოთახის თამაში ჯერ არ დაწყებულა."}</p>
          <div className="host-game-actions">
            <Link to="/dashboard">Dashboard</Link>
            <Link to="/">მთავარი გვერდი</Link>
          </div>
        </section>
      </main>
    );
  }

  if (!currentUser || !isHost) {
    return (
      <main className="host-game-page">
        <section className="host-game-card">
          <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
          <h1>წვდომა შეზღუდულია</h1>
          <p>ეს გვერდი განკუთვნილია მხოლოდ ჰოსტისთვის.</p>
          <div className="host-game-actions">
            <Link to="/join-room">ოთახში შესვლა</Link>
            <Link to="/">მთავარი გვერდი</Link>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="host-dashboard-page">
      <section className="host-dashboard-shell">
        <header className="host-dashboard-header">
          <div>
            <p className="host-eyebrow">HOST მონიტორი</p>
            <h1>{roomData.roomName || "სატესტო ოთახი"}</h1>
            <p className="host-meta">
              ოთახი: <strong>{currentRoomCode}</strong> · ეტაპი:{" "}
              <strong>{getPhaseLabel(roomPhase, currentRoomPhotoRound)}</strong>
            </p>
          </div>
          <div className={`host-status-pill status-${roomGameStatus}`}>
            {getRoomStatusLabel(roomGameStatus)}
          </div>
        </header>

        <section className="host-control-panel">
          {roomGameStatus === "lobby" ? (
            <button
              type="button"
              className="host-control-btn"
              onClick={() => navigate(`/room/${currentRoomCode}`)}
            >
              თამაშის დაწყება
            </button>
          ) : null}

          {roomGameStatus === "playing" ? (
            <button
              type="button"
              className="host-control-btn"
              onClick={handlePause}
              disabled={isUpdatingStatus}
            >
              თამაშის დაპაუზება
            </button>
          ) : null}

          {roomGameStatus === "paused" ? (
            <button
              type="button"
              className="host-control-btn"
              onClick={handleResume}
              disabled={isUpdatingStatus}
            >
              გაგრძელება
            </button>
          ) : null}

          {roomGameStatus !== "lobby" &&
          roomGameStatus !== "stopped" &&
          roomGameStatus !== "finished" ? (
            <button
              type="button"
              className="host-control-btn stop"
              onClick={() => setIsStopConfirmOpen(true)}
              disabled={isUpdatingStatus}
            >
              თამაშის შეჩერება
            </button>
          ) : null}

          <Link to="/dashboard" className="host-link-btn">
            Dashboard
          </Link>
          <Link to="/" className="host-link-btn">
            მთავარი გვერდი
          </Link>
        </section>

        <section className="host-team-grid">
          {monitorTeams.map((team) => {
            const teamPhase = normalizeRoomPhase(team.progress.phase || roomPhase);
            const teamStatus = getTeamStatusLabel(team.progress, roomGameStatus);
            const questionAnswered = Boolean(team.progress.answered || team.progress.status === "submitted");
            const submittedPhoto = photoAnswerMap[team.teamId] || photoAnswerMap[`team_${team.teamId}`];
            const photoQuestionCount = Array.isArray(team.teamPhotoRound?.questions)
              ? team.teamPhotoRound.questions.length
              : 0;

            return (
              <article className="host-team-card" key={`team-card-${team.teamId}`}>
                <div className="host-team-card-top">
                  <div>
                    <p>გუნდი #{team.teamId}</p>
                    <h2>{team.name}</h2>
                  </div>
                  <div className="host-team-score">{team.score.toLocaleString()}</div>
                </div>

                <div className="host-team-badges">
                  <span>{getPhaseLabel(teamPhase, team.teamPhotoRound)}</span>
                  <span className={`team-status status-${roomGameStatus}`}>{teamStatus}</span>
                </div>

                <div className="host-team-progress">
                  <div>
                    <small>ტექსტური პროგრესი</small>
                    <strong>
                      {team.textTotal > 0 ? `${team.safeTextCurrent}/${team.textTotal}` : "-"}
                    </strong>
                  </div>
                  <div>
                    <small>ფოტო პროგრესი</small>
                    <strong>
                      {`${team.teamPhotoRoundIndex + 1}/${Math.max(
                        Array.isArray(roomData.photoRounds) ? roomData.photoRounds.length : 0,
                        1
                      )} · ${Math.min(team.teamPhotoQuestionIndex + 1, Math.max(photoQuestionCount, 1))}/${Math.max(
                        photoQuestionCount,
                        1
                      )}`}
                    </strong>
                  </div>
                </div>

                <div className="host-team-flags">
                  <span>{questionAnswered ? "პასუხი დაფიქსირდა" : "პასუხი არ დაფიქსირდა"}</span>
                  <span>
                    {team.progress.waitingForHost
                      ? "ელოდება წამყვანს"
                      : team.progress.waitingForTeams
                        ? "ელოდება სხვა გუნდს"
                        : "აქტიური"}
                  </span>
                </div>

                {submittedPhoto?.answer ? (
                  <div className="host-team-photo-answer">
                    <small>ფოტო პასუხი</small>
                    <p>{submittedPhoto.answer}</p>
                  </div>
                ) : null}

                <div className="host-avatar-row">
                  {team.players.map((player) => {
                    const playerId = String(player?.playerId || player?.id || "");
                    const isCaptain = playerId === String(team.captainPlayerId || "");

                    return (
                      <div className="host-avatar-item" key={`${team.teamId}-${playerId}`}>
                        <div className="host-avatar-wrap">
                          <img
                            src={player?.avatarUrl || "/assets/brand/vsr.png"}
                            alt={player?.name || "player"}
                          />
                          {isCaptain ? <span className="captain-badge">კაპ.</span> : null}
                        </div>
                        <small>{player?.name || "მოთამაშე"}</small>
                      </div>
                    );
                  })}
                </div>
              </article>
            );
          })}

          {monitorTeams.length === 0 ? (
            <article className="host-team-card host-empty-card">
              <h2>გუნდები ჯერ არ არის</h2>
              <p>დაელოდე მოთამაშეების შეერთებას.</p>
            </article>
          ) : null}
        </section>

        {roomPhase === GAME_PHASES.PHOTO && currentPhotoQuestion ? (
          <section className="host-photo-panel">
            <div className="host-photo-top">
              <div>
                <p>{getPhaseLabel(roomPhase, currentRoomPhotoRound)}</p>
                <h2>
                  კითხვა {currentRoomPhotoQuestionIndex + 1}/
                  {Array.isArray(currentRoomPhotoRound?.questions) ? currentRoomPhotoRound.questions.length : 0}
                </h2>
              </div>
              <span className="host-correct-answer">
                სწორი პასუხი: {currentPhotoQuestion.correctAnswer}
              </span>
            </div>

            <h3>{currentPhotoQuestion.question}</h3>

            <div className="host-photo-grid">
              {(currentPhotoQuestion.images || []).map((url, index) => (
                <div className="host-photo-cell" key={`${currentPhotoQuestion.id}-${index}`}>
                  <img src={url} alt={`photo-${index + 1}`} />
                </div>
              ))}
            </div>

            <div className="host-photo-submissions">
              {monitorTeams.map((team) => {
                const submitted = photoAnswerMap[team.teamId] || photoAnswerMap[`team_${team.teamId}`];
                return (
                  <article className="host-answer-card" key={`photo-submitted-${team.teamId}`}>
                    <h4>{team.name}</h4>
                    <p>{submitted?.answer || "ჯერ არ გაგზავნილა"}</p>
                    <small>{submitted?.submittedAt ? "გაგზავნილია" : "მოლოდინი"}</small>
                  </article>
                );
              })}
            </div>

            {allSubmittedCurrentPhoto ? (
              <div className="host-judge-panel">
                <h4>გადაწყვეტილება</h4>
                <div className="host-judge-buttons">
                  {monitorTeams.map((team) => (
                    <button
                      key={`only-${team.teamId}`}
                      type="button"
                      onClick={() => handleJudge([team.teamId])}
                      disabled={isJudging || roomGameStatus !== "playing"}
                    >
                      სწორი მხოლოდ {team.name}
                    </button>
                  ))}

                  <button
                    type="button"
                    onClick={() => handleJudge(monitorTeams.map((team) => team.teamId))}
                    disabled={isJudging || roomGameStatus !== "playing"}
                  >
                    ყველა სწორი
                  </button>

                  <button
                    type="button"
                    onClick={() => handleJudge([])}
                    disabled={isJudging || roomGameStatus !== "playing"}
                  >
                    არცერთი სწორი
                  </button>
                </div>

                {monitorTeams.length > 2 ? (
                  <div className="host-judge-multi">
                    <p>მონიშნე რამდენიმე სწორი გუნდი:</p>
                    <div className="host-judge-list">
                      {monitorTeams.map((team) => {
                        const checked = selectedCorrectTeamIds.includes(team.teamId);
                        return (
                          <label key={`select-${team.teamId}`}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleTeamSelection(team.teamId)}
                            />
                            {team.name}
                          </label>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleJudge(selectedCorrectTeamIds)}
                      disabled={
                        isJudging ||
                        roomGameStatus !== "playing" ||
                        selectedCorrectTeamIds.length === 0
                      }
                    >
                      მონიშნული გუნდების დადასტურება
                    </button>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="host-judge-panel">
                <h4>გადაწყვეტილება</h4>
                <p>დაელოდე სანამ ყველა გუნდი გაგზავნის პასუხს.</p>
              </div>
            )}
          </section>
        ) : null}

        <div className="host-bottom-links">
          <Link to={`/results/${currentRoomCode}`}>შედეგები</Link>
          <Link to="/dashboard">Dashboard</Link>
          <Link to="/">მთავარი გვერდი</Link>
        </div>

        <ConfirmModal
          open={isStopConfirmOpen}
          title="თამაშის შეჩერება"
          message="დარწმუნებული ხარ რომ თამაშის შეჩერება გინდა?"
          confirmText="შეჩერება"
          cancelText="გაუქმება"
          onCancel={() => setIsStopConfirmOpen(false)}
          onConfirm={handleStop}
          isProcessing={isUpdatingStatus}
          variant="danger"
        />
      </section>
    </main>
  );
}

export default HostGame;
