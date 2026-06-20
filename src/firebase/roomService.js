import {
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc
} from "firebase/firestore";

import { ROOM_STATUSES } from "../config/gameConfig.js";
import {
  assignCaptainIfMissing,
  createPlayerShape,
  getAvatarForPlayerSeed,
  getTeamCaptain
} from "../utils/playerHelpers.js";
import { db } from "./firebaseConfig.js";

function generateRoomCode() {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

function createInitialTeams(teamCount) {
  return Array.from({ length: teamCount }, (_, index) => {
    const teamId = String(index + 1);

    return {
      id: teamId,
      teamId,
      name: `\u10D2\u10E3\u10DC\u10D3\u10D8 ${teamId}`,
      score: 0,
      captainPlayerId: "",
      status: ROOM_STATUSES.LOBBY,
      players: []
    };
  });
}

function normalizeTeam(team, fallbackId = "") {
  const teamId = String(team?.teamId || team?.id || fallbackId || "");
  const safePlayers = Array.isArray(team?.players) ? team.players : [];

  return {
    ...team,
    id: teamId,
    teamId,
    name: team?.name || `\u10D2\u10E3\u10DC\u10D3\u10D8 ${teamId}`,
    score: Number(team?.score || 0),
    status: team?.status || ROOM_STATUSES.LOBBY,
    players: safePlayers.map((player) => {
      const playerId = String(player?.playerId || player?.id || "");
      const normalized = createPlayerShape({
        playerId,
        name: player?.name || "",
        avatarUrl: player?.avatarUrl,
        isCaptain: Boolean(player?.isCaptain),
        joinedAt: player?.joinedAt
      });

      return {
        ...normalized,
        id: normalized.playerId
      };
    })
  };
}

function withCaptain(team) {
  const normalizedTeam = normalizeTeam(team);
  const teamWithCaptain = assignCaptainIfMissing(normalizedTeam);
  const captain = getTeamCaptain(teamWithCaptain);

  return {
    ...teamWithCaptain,
    captainPlayerId: String(captain?.playerId || captain?.id || "")
  };
}

export async function createRoomInFirestore({ settings, host }) {
  let roomCode = generateRoomCode();

  let roomRef = doc(db, "rooms", roomCode);
  let roomSnap = await getDoc(roomRef);

  while (roomSnap.exists()) {
    roomCode = generateRoomCode();
    roomRef = doc(db, "rooms", roomCode);
    roomSnap = await getDoc(roomRef);
  }

  const totalQuestions =
    Number(settings.easyQuestionCount || 0) +
    Number(settings.mediumQuestionCount || 0) +
    Number(settings.hardQuestionCount || 0);

  const teamCount = Number(settings.teamCount || 2);
  const teams = createInitialTeams(teamCount);

  const roomData = {
    ...settings,
    roomCode,
    hostId: host.uid,
    hostName: host.displayName || "Host",
    hostEmail: host.email || "",
    status: ROOM_STATUSES.LOBBY,
    gameStatus: "lobby",
    gamePhase: "text",
    phase: "text",
    activeRound: "text",

    questionCount: totalQuestions,

    stages: {
      easy: Number(settings.easyQuestionCount || 0),
      medium: Number(settings.mediumQuestionCount || 0),
      hard: Number(settings.hardQuestionCount || 0)
    },

    teams,
    activeTeams: [],

    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  await setDoc(roomRef, roomData);

  return roomData;
}

export async function getRoomByCode(roomCode) {
  const cleanCode = String(roomCode).trim().toUpperCase();

  const roomRef = doc(db, "rooms", cleanCode);
  const roomSnap = await getDoc(roomRef);

  if (!roomSnap.exists()) {
    return null;
  }

  return {
    id: roomSnap.id,
    ...roomSnap.data()
  };
}

export function listenToRoom(roomCode, callback, errorCallback) {
  const cleanCode = String(roomCode).trim().toUpperCase();
  const roomRef = doc(db, "rooms", cleanCode);

  return onSnapshot(
    roomRef,
    (roomSnap) => {
      if (!roomSnap.exists()) {
        callback(null);
        return;
      }

      callback({
        id: roomSnap.id,
        ...roomSnap.data()
      });
    },
    errorCallback
  );
}

export async function joinTeamInFirestore({ roomCode, teamId, playerName }) {
  const cleanCode = String(roomCode).trim().toUpperCase();
  const cleanName = String(playerName).trim();

  if (!cleanName) {
    throw new Error("Player name is required.");
  }

  const roomRef = doc(db, "rooms", cleanCode);

  const playerId =
    localStorage.getItem("vsr_player_id") ||
    Math.random().toString(36).substring(2, 12);

  localStorage.setItem("vsr_player_id", playerId);
  const avatarUrl = getAvatarForPlayerSeed(`${cleanName}-${playerId}`);

  await runTransaction(db, async (transaction) => {
    const roomSnap = await transaction.get(roomRef);

    if (!roomSnap.exists()) {
      throw new Error("Room not found.");
    }

    const room = roomSnap.data();

    if (
      room.status === ROOM_STATUSES.STARTED ||
      room.status === ROOM_STATUSES.PAUSED ||
      room.status === "playing" ||
      room.status === ROOM_STATUSES.STOPPED ||
      room.status === ROOM_STATUSES.FINISHED
    ) {
      throw new Error("This game has already started.");
    }

    const maxPlayersPerTeam = Number(room.playersPerTeam || 2);

    const teams = Array.isArray(room.teams) ? room.teams : [];

    const withoutPlayer = teams.map((team, index) => {
      const normalized = normalizeTeam(team, String(index + 1));
      return {
        ...normalized,
        players: normalized.players.filter((player) => {
          const pid = String(player?.playerId || player?.id || "");
          return pid !== String(playerId);
        })
      };
    });

    const updatedTeams = withoutPlayer.map((team) => {
      if (String(team.id) !== String(teamId)) {
        return team;
      }

      if ((team.players || []).length >= maxPlayersPerTeam) {
        throw new Error("No free slot in this team.");
      }

      const newPlayer = createPlayerShape({
        playerId,
        name: cleanName,
        avatarUrl,
        joinedAt: new Date().toISOString()
      });

      return {
        ...team,
        players: [
          ...(team.players || []),
          {
            ...newPlayer,
            id: newPlayer.playerId
          }
        ]
      };
    }).map((team) => withCaptain(team));

    const activeTeams = updatedTeams.filter((team) => (team.players || []).length > 0);

    transaction.update(roomRef, {
      teams: updatedTeams,
      activeTeams,
      updatedAt: serverTimestamp()
    });
  });

  localStorage.setItem(
    "vsr_player",
    JSON.stringify({
      id: playerId,
      playerId,
      name: cleanName,
      teamId: String(teamId),
      roomCode: cleanCode,
      avatarUrl,
      joinedAt: new Date().toISOString()
    })
  );
}

export async function updateTeamNameInFirestore({
  roomCode,
  teamId,
  playerId,
  teamName
}) {
  const cleanCode = String(roomCode || "").trim().toUpperCase();
  const cleanTeamId = String(teamId || "").trim();
  const cleanPlayerId = String(playerId || "").trim();
  const cleanTeamName = String(teamName || "").trim();

  if (!cleanCode || !cleanTeamId || !cleanPlayerId) {
    throw new Error("Missing team rename parameters.");
  }

  if (!cleanTeamName) {
    throw new Error("Team name is required.");
  }

  if (cleanTeamName.length > 32) {
    throw new Error("Team name is too long.");
  }

  const roomRef = doc(db, "rooms", cleanCode);

  await runTransaction(db, async (transaction) => {
    const roomSnap = await transaction.get(roomRef);

    if (!roomSnap.exists()) {
      throw new Error("Room not found.");
    }

    const room = roomSnap.data();

    if (
      room.status === ROOM_STATUSES.STARTED ||
      room.status === ROOM_STATUSES.PAUSED ||
      room.status === ROOM_STATUSES.STOPPED ||
      room.status === ROOM_STATUSES.FINISHED ||
      room.status === "playing"
    ) {
      throw new Error("Cannot rename team after game start.");
    }

    const roomTeams = Array.isArray(room.teams) ? room.teams : [];
    const updatedTeams = roomTeams.map((team, index) => normalizeTeam(team, String(index + 1)));

    const targetTeamIndex = updatedTeams.findIndex(
      (team) => String(team.id) === cleanTeamId || String(team.teamId) === cleanTeamId
    );

    if (targetTeamIndex < 0) {
      throw new Error("Team not found.");
    }

    const targetTeam = withCaptain(updatedTeams[targetTeamIndex]);
    const captainId = String(targetTeam.captainPlayerId || "");

    if (captainId && captainId !== cleanPlayerId) {
      throw new Error("Only team captain can rename the team.");
    }

    updatedTeams[targetTeamIndex] = {
      ...targetTeam,
      name: cleanTeamName
    };

    const activeTeams = updatedTeams
      .filter((team) => (team.players || []).length > 0)
      .map((team) => ({
        ...team,
        name: team.name
      }));

    const scores = { ...(room.scores || {}) };
    const teamProgress = { ...(room.teamProgress || {}) };

    const progressKey = cleanTeamId;
    const legacyKey = `team_${cleanTeamId}`;

    if (teamProgress[progressKey]) {
      teamProgress[progressKey] = {
        ...teamProgress[progressKey],
        teamName: cleanTeamName,
        updatedAt: new Date().toISOString()
      };
    }

    if (teamProgress[legacyKey]) {
      teamProgress[legacyKey] = {
        ...teamProgress[legacyKey],
        teamName: cleanTeamName,
        updatedAt: new Date().toISOString()
      };
    }

    if (scores[progressKey] !== undefined) {
      scores[progressKey] = Number(scores[progressKey] || 0);
    }

    if (scores[legacyKey] !== undefined) {
      scores[legacyKey] = Number(scores[legacyKey] || 0);
    }

    transaction.update(roomRef, {
      teams: updatedTeams,
      activeTeams,
      teamProgress,
      scores,
      updatedAt: serverTimestamp()
    });
  });
}

export async function pauseRoomGame(roomCode) {
  const cleanCode = String(roomCode || "").trim().toUpperCase();
  const roomRef = doc(db, "rooms", cleanCode);

  await updateDoc(roomRef, {
    status: ROOM_STATUSES.PAUSED,
    gameStatus: "paused",
    pausedAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
}

export async function resumeRoomGame(roomCode) {
  const cleanCode = String(roomCode || "").trim().toUpperCase();
  const roomRef = doc(db, "rooms", cleanCode);

  await updateDoc(roomRef, {
    status: ROOM_STATUSES.STARTED,
    gameStatus: "running",
    resumedAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
}

export async function stopRoomGame(roomCode) {
  const cleanCode = String(roomCode || "").trim().toUpperCase();
  const roomRef = doc(db, "rooms", cleanCode);

  await updateDoc(roomRef, {
    status: ROOM_STATUSES.STOPPED,
    gameStatus: "stopped",
    stoppedAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
}

export async function pauseGame(roomCode) {
  return pauseRoomGame(roomCode);
}

export async function resumeGame(roomCode) {
  return resumeRoomGame(roomCode);
}

export async function stopGame(roomCode) {
  return stopRoomGame(roomCode);
}
