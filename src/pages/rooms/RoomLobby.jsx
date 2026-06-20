import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { useAuth } from "../../context/AuthContext.jsx";
import { ROOM_STATUSES } from "../../config/gameConfig.js";
import { createGameQuestionSets } from "../../utils/questionPicker.js";
import {
  getActiveQuestions,
  filterQuestionsByRoomSettings
} from "../../firebase/questionService.js";
import { initializeTeamProgress } from "../../firebase/gameService.js";
import {
  joinTeamInFirestore,
  listenToRoom,
  updateTeamNameInFirestore
} from "../../firebase/roomService.js";
import { assignCaptainIfMissing } from "../../utils/playerHelpers.js";

import "./RoomLobby.css";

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

function getPlayerId(player) {
  return String(player?.playerId || player?.id || "");
}

function getTeamId(team) {
  return String(team?.id || team?.teamId || "");
}

function getTeamCaptainId(team) {
  const explicit = String(team?.captainPlayerId || "");
  if (explicit) {
    return explicit;
  }

  const players = Array.isArray(team?.players) ? team.players : [];
  const captain = players.find((player) => Boolean(player?.isCaptain)) || players[0];
  return getPlayerId(captain);
}

function isStartedStatus(status) {
  return (
    status === ROOM_STATUSES.STARTED ||
    status === ROOM_STATUSES.PAUSED ||
    status === ROOM_STATUSES.STOPPED ||
    status === ROOM_STATUSES.FINISHED ||
    status === "playing"
  );
}

function isActiveGameStatus(gameStatus) {
  const value = String(gameStatus || "").toLowerCase();
  return (
    value === "running" ||
    value === "playing" ||
    value === "paused" ||
    value === "stopped" ||
    value === "finished"
  );
}

function RoomLobby() {
  const { roomCode } = useParams();
  const navigate = useNavigate();
  const { currentUser } = useAuth();

  const currentRoomCode = String(roomCode || "").toUpperCase();
  const [roomData, setRoomData] = useState(null);
  const [teams, setTeams] = useState([]);
  const [teamNameDrafts, setTeamNameDrafts] = useState({});

  const [playerName, setPlayerName] = useState(() => {
    const saved = readLocalStorageJson("vsr_player");
    return String(saved?.name || "");
  });

  const [roomLoading, setRoomLoading] = useState(true);
  const [roomError, setRoomError] = useState("");
  const [joinError, setJoinError] = useState("");
  const [startError, setStartError] = useState("");
  const [renameError, setRenameError] = useState("");
  const [isStarting, setIsStarting] = useState(false);
  const [renamingTeamId, setRenamingTeamId] = useState("");
  const [codeCopied, setCodeCopied] = useState(false);
  const [hasAutoRedirected, setHasAutoRedirected] = useState(false);

  const localPlayer = readLocalStorageJson("vsr_player") || {};
  const localPlayerId = String(
    localPlayer?.playerId ||
      localPlayer?.id ||
      localStorage.getItem("vsr_player_id") ||
      ""
  );
  const localTeamId = String(localPlayer?.teamId || "");

  const totalPlayers = useMemo(() => {
    return teams.reduce((sum, team) => {
      return sum + (team.players?.length || 0);
    }, 0);
  }, [teams]);

  const playersPerTeam = Number(roomData?.playersPerTeam || 2);
  const requiredTeamCount = Number(roomData?.teamCount || teams.length || 2);
  const isHost = Boolean(currentUser?.uid && roomData?.hostId && currentUser.uid === roomData.hostId);
  const roomStarted = isStartedStatus(roomData?.status) || isActiveGameStatus(roomData?.gameStatus);
  const canStartGame =
    isHost &&
    !roomStarted &&
    teams.length >= requiredTeamCount &&
    teams.every((team) => (team?.players || []).length > 0);
  const roomStatusLabel = roomStarted ? "თამაში დაწყებულია" : "ლობი ღიაა";

  useEffect(() => {
    if (currentRoomCode) {
      localStorage.setItem("vsr_last_room_code", currentRoomCode);
    }
  }, [currentRoomCode]);

  useEffect(() => {
    setHasAutoRedirected(false);
  }, [currentRoomCode]);

  useEffect(() => {
    setTeamNameDrafts((prev) => {
      const next = { ...prev };
      teams.forEach((team) => {
        const teamId = getTeamId(team);
        const serverName = String(team?.name || `გუნდი ${teamId}`);
        if (next[teamId] === undefined) {
          next[teamId] = serverName;
        }
      });
      return next;
    });
  }, [teams]);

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
          setTeams([]);
          setRoomLoading(false);
          return;
        }

        setRoomData(data);
        setTeams(Array.isArray(data.teams) ? data.teams : []);
        setRoomLoading(false);
      },
      (error) => {
        console.error("ROOM LISTENER ERROR:", error);
        setRoomError("ოთახის მონაცემების ჩატვირთვა ვერ მოხერხდა.");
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
    const roomStatus = roomData?.status;
    const roomGameStatus = roomData?.gameStatus;
    const isGameStarted = isStartedStatus(roomStatus) || isActiveGameStatus(roomGameStatus);

    if (!roomData || !isGameStarted || hasAutoRedirected) {
      return;
    }

    const activeTeams =
      roomData.activeTeams?.length > 0
        ? roomData.activeTeams
        : (roomData.teams || []).filter((team) => (team.players || []).length > 0);

    if (isHost) {
      setHasAutoRedirected(true);
      navigate(`/host-game/${currentRoomCode}`, { replace: true });
      return;
    }

    if (!localTeamId) {
      return;
    }

    const savedRoomCode = String(localPlayer?.roomCode || "").toUpperCase();

    if (savedRoomCode !== currentRoomCode) {
      return;
    }

    const teamExists = activeTeams.some((team) => getTeamId(team) === localTeamId);

    if (!teamExists) {
      return;
    }

    setHasAutoRedirected(true);
    navigate(`/team-game/${currentRoomCode}/${localTeamId}`, {
      replace: true
    });
  }, [
    roomData,
    currentRoomCode,
    navigate,
    isHost,
    hasAutoRedirected,
    localPlayer?.roomCode,
    localTeamId
  ]);

  async function joinTeam(teamId) {
    setJoinError("");
    setStartError("");
    setRenameError("");

    if (roomStarted) {
      setJoinError("თამაში უკვე დაწყებულია. გამოიყენე სწორი თამაშის ბმული.");
      return;
    }

    const cleanName = playerName.trim();

    if (!cleanName) {
      setJoinError("ჯერ ჩაწერე შენი სახელი.");
      return;
    }

    try {
      await joinTeamInFirestore({
        roomCode: currentRoomCode,
        teamId,
        playerName: cleanName
      });

      const savedPlayer = readLocalStorageJson("vsr_player") || {};
      localStorage.setItem(
        "vsr_player",
        JSON.stringify({
          id: savedPlayer.id || savedPlayer.playerId || "",
          playerId: savedPlayer.playerId || savedPlayer.id || "",
          name: cleanName,
          roomCode: currentRoomCode,
          teamId: String(teamId),
          avatarUrl: savedPlayer.avatarUrl || "",
          joinedAt: new Date().toISOString()
        })
      );
    } catch (error) {
      console.error("JOIN TEAM ERROR:", error);
      setJoinError(error.message || "გუნდში შესვლა ვერ მოხერხდა.");
    }
  }

  async function copyRoomCode() {
    try {
      await navigator.clipboard?.writeText(currentRoomCode);
      setCodeCopied(true);
      window.setTimeout(() => setCodeCopied(false), 1600);
    } catch {
      setCodeCopied(false);
    }
  }

  async function renameTeam(teamId) {
    setRenameError("");
    setJoinError("");
    setStartError("");

    const draftName = String(teamNameDrafts[String(teamId)] || "").trim();

    if (!draftName) {
      setRenameError("გუნდის სახელი აუცილებელია.");
      return;
    }

    if (!localPlayerId) {
      setRenameError("კაპიტნის სესია ვერ მოიძებნა.");
      return;
    }

    setRenamingTeamId(String(teamId));

    try {
      await updateTeamNameInFirestore({
        roomCode: currentRoomCode,
        teamId: String(teamId),
        playerId: localPlayerId,
        teamName: draftName
      });
    } catch (error) {
      console.error("TEAM RENAME ERROR:", error);
      setRenameError(error.message || "გუნდის სახელი ვერ განახლდა.");
    } finally {
      setRenamingTeamId("");
    }
  }

  async function startGame() {
    setStartError("");
    setJoinError("");
    setRenameError("");

    if (!roomData) {
      setStartError("ოთახის მონაცემები ჯერ არ ჩატვირთულა.");
      return;
    }

    if (!isHost) {
      setStartError("თამაშის დაწყება მხოლოდ ოთახის წამყვანს შეუძლია.");
      return;
    }

    if (roomStarted) {
      navigate(`/host-game/${currentRoomCode}`, { replace: true });
      return;
    }

    const notJoinedTeams = teams.filter((team) => (team.players || []).length === 0);

    if (notJoinedTeams.length > 0 || teams.length < requiredTeamCount) {
      setStartError("თამაშის დაწყებამდე ყველა გუნდი უნდა იყოს დაკომპლექტებული მინიმუმ ერთი მოთამაშით.");
      return;
    }

    const preparedTeams = teams.map((team, teamIndex) => {
      const safePlayers = Array.isArray(team.players) ? team.players : [];
      const normalizedPlayers = safePlayers.map((player, playerIndex) => {
        const playerId = String(player?.playerId || player?.id || `p_${team.id}_${playerIndex + 1}`);
        return {
          ...player,
          id: playerId,
          playerId,
          name: String(player?.name || "").trim() || `Player ${playerIndex + 1}`,
          avatarUrl: String(player?.avatarUrl || "").trim() || "/assets/brand/vsr.png",
          isCaptain: Boolean(player?.isCaptain),
          joinedAt: player?.joinedAt || new Date().toISOString()
        };
      });

      const captainAssignedTeam = assignCaptainIfMissing({
        ...team,
        id: String(team.id || team.teamId || teamIndex + 1),
        teamId: String(team.teamId || team.id || teamIndex + 1),
        players: normalizedPlayers
      });

      const captainPlayer =
        (captainAssignedTeam.players || []).find((player) => player.isCaptain) ||
        captainAssignedTeam.players?.[0] ||
        null;

      return {
        ...captainAssignedTeam,
        id: String(captainAssignedTeam.id || captainAssignedTeam.teamId || teamIndex + 1),
        teamId: String(captainAssignedTeam.teamId || captainAssignedTeam.id || teamIndex + 1),
        score: 0,
        status: ROOM_STATUSES.STARTED,
        captainPlayerId: String(captainPlayer?.playerId || captainPlayer?.id || "")
      };
    });

    const activeTeams = preparedTeams.filter((team) => (team.players || []).length > 0);

    if (activeTeams.length < requiredTeamCount) {
      setStartError("არასაკმარისი გუნდებია. შეავსე ყველა საჭირო გუნდი.");
      return;
    }

    setIsStarting(true);

    try {
      const firestoreQuestions = await getActiveQuestions();
      const availableQuestions = filterQuestionsByRoomSettings(firestoreQuestions, roomData);

      if (!availableQuestions || availableQuestions.length === 0) {
        throw new Error("კითხვები ვერ მოიძებნა. შეამოწმე კითხვების ბაზა.");
      }

      const {
        teamQuestionSets,
        photoRounds,
        textTotalCount
      } = createGameQuestionSets({
        questions: availableQuestions,
        teams: activeTeams,
        easyCount: roomData.stages?.easy || roomData.easyQuestionCount || 3,
        mediumCount: roomData.stages?.medium || roomData.mediumQuestionCount || 3,
        hardCount: roomData.stages?.hard || roomData.hardQuestionCount || 3
      });

      await initializeTeamProgress({
        roomCode: currentRoomCode,
        teams: preparedTeams,
        activeTeams,
        teamQuestionSets,
        photoRounds,
        textQuestionCount: textTotalCount
      });
    } catch (error) {
      console.error("START GAME ERROR:", error);
      setStartError(error.message || "თამაშის დაწყება ვერ მოხერხდა.");
    } finally {
      setIsStarting(false);
    }
  }

  if (roomLoading) {
    return (
      <main className="room-lobby-page">
        <section className="room-lobby-shell">
          <div className="room-empty-card">
            <h1>ოთახი იტვირთება</h1>
            <p>გთხოვ მოიცადე...</p>
          </div>
        </section>
      </main>
    );
  }

  if (roomError) {
    return (
      <main className="room-lobby-page">
        <section className="room-lobby-shell">
          <div className="room-empty-card">
            <h1>ოთახი ვერ მოიძებნა</h1>
            <p>{roomError}</p>
            <Link to="/join-room">ოთახში დაბრუნება</Link>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="room-lobby-page">
      <section className="room-lobby-shell">
        <header className="room-header">
          <div className="room-title-block">
            <p className="room-kicker">ოთახის ლობი</p>
            <h1>{roomData?.roomName || "სატესტო ოთახი"}</h1>
            <p className="room-subtitle">აირჩიე გუნდი და დაელოდე თამაშის დაწყებას.</p>
          </div>
          <div className="room-code-panel">
            <span>{roomStatusLabel}</span>
            <strong>{currentRoomCode}</strong>
            <button type="button" onClick={copyRoomCode}>
              {codeCopied ? "კოპირებულია" : "კოდის კოპირება"}
            </button>
          </div>
        </header>

        <div className="room-content-grid">
          <aside className="room-sidebar">
            <article className="room-settings-card">
              <h2>ოთახის ინფორმაცია</h2>
              <div className="room-info-grid">
                <div className="room-info-row">
                  <span>რეჟიმი</span>
                  <strong>{roomData?.mode || roomData?.gameMode || "classic"}</strong>
                </div>
                <div className="room-info-row">
                  <span>ტაიმერი</span>
                  <strong>{roomData?.questionTime || 60} წმ</strong>
                </div>
                <div className="room-info-row">
                  <span>ტექსტი</span>
                  <strong>{roomData?.questionCount || 0}</strong>
                </div>
                <div className="room-info-row">
                  <span>ფოტო</span>
                  <strong>{roomData?.enabledRounds?.photo === false ? 0 : "On"}</strong>
                </div>
                <div className="room-info-row">
                  <span>გუნდები</span>
                  <strong>{requiredTeamCount}</strong>
                </div>
                <div className="room-info-row">
                  <span>მოთამაშე</span>
                  <strong>{totalPlayers}</strong>
                </div>
              </div>
            </article>

            {!isHost ? (
              <article className="room-join-card">
                <label htmlFor="player-name">შენი სახელი</label>
                <input
                  id="player-name"
                  value={playerName}
                  onChange={(event) => setPlayerName(event.target.value)}
                  placeholder="მაგ: ნიკა"
                  disabled={roomStarted}
                />
                <p className="room-host-note">თამაშს ოთახის წამყვანი იწყებს.</p>
              </article>
            ) : (
              <p className="room-host-note">ჰოსტი გუნდში არ თამაშობს.</p>
            )}

            {isHost ? (
              <button
                type="button"
                className="start-game-btn"
                onClick={startGame}
                disabled={isStarting || !canStartGame}
              >
                {isStarting ? "იწყება..." : "თამაშის დაწყება"}
              </button>
            ) : null}

            <Link className="back-link" to={isHost ? "/dashboard" : "/join-room"}>
              {isHost ? "← Dashboard" : "← ოთახებში დაბრუნება"}
            </Link>

            {joinError ? <p className="room-error">{joinError}</p> : null}
            {startError ? <p className="room-error">{startError}</p> : null}
            {renameError ? <p className="room-error">{renameError}</p> : null}
          </aside>

          <section className="teams-grid">
            {teams.map((team) => {
              const teamId = getTeamId(team);
              const players = Array.isArray(team.players) ? team.players : [];
              const isFull = players.length >= playersPerTeam;
              const captainId = getTeamCaptainId(team);
              const canRenameTeam =
                !roomStarted &&
                localPlayerId &&
                localTeamId === teamId &&
                captainId === localPlayerId;

              return (
                <article className="team-card" key={teamId}>
                  <div className="team-card-top">
                    <div>
                      <p>გუნდი {teamId}</p>
                      <h2>{team.name || `გუნდი ${teamId}`}</h2>
                    </div>
                    <span>
                      {players.length}/{playersPerTeam}
                    </span>
                  </div>

                  {canRenameTeam ? (
                    <div className="team-rename-row">
                      <input
                        value={teamNameDrafts[teamId] || team.name || ""}
                        onChange={(event) => {
                          const value = event.target.value;
                          setTeamNameDrafts((prev) => ({
                            ...prev,
                            [teamId]: value
                          }));
                        }}
                        placeholder="გუნდის სახელი"
                        maxLength={32}
                      />
                      <button
                        type="button"
                        className="rename-btn"
                        onClick={() => renameTeam(teamId)}
                        disabled={renamingTeamId === teamId}
                      >
                        {renamingTeamId === teamId ? "..." : "შენახვა"}
                      </button>
                    </div>
                  ) : null}

                  <div className="team-avatar-row">
                    {players.length === 0 ? (
                      <p className="team-empty">ჯერ არავინ შესულა</p>
                    ) : (
                      players.map((player) => {
                        const playerId = getPlayerId(player);
                        const isCaptain = playerId === captainId;

                        return (
                          <div className="team-avatar-item" key={`${teamId}-${playerId}`}>
                            <div className="team-avatar-wrap">
                              <img
                                src={player?.avatarUrl || "/assets/brand/vsr.png"}
                                alt={player?.name || "player"}
                              />
                              {isCaptain ? <span className="captain-dot">კაპ.</span> : null}
                            </div>
                            <small>{player?.name || "მოთამაშე"}</small>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => joinTeam(teamId)}
                    disabled={isFull || roomStarted}
                  >
                    {roomStarted
                      ? "თამაში დაიწყო"
                      : isFull
                        ? "გუნდი სავსეა"
                        : "ამ გუნდში შესვლა"}
                  </button>
                </article>
              );
            })}
          </section>
        </div>
      </section>
    </main>
  );
}

export default RoomLobby;
