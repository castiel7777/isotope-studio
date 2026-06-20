import {
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  updateDoc
} from "firebase/firestore";

import {
  DEFAULT_ENABLED_ROUNDS,
  GAME_PHASES,
  ROUND_DEFINITIONS,
  ROOM_STATUSES,
  SCORE_CONFIG,
  calculateManualRoundScore
} from "../config/gameConfig.js";
import { db } from "./firebaseConfig.js";

export const ROOM_PHASES = Object.freeze({
  TEXT: GAME_PHASES.TEXT,
  PHOTO: GAME_PHASES.PHOTO,
  TRUE_FALSE: GAME_PHASES.TRUE_FALSE,
  MULTIPLE_CHOICE: GAME_PHASES.MULTIPLE_CHOICE,
  BLITZ: GAME_PHASES.BLITZ,
  RISK: GAME_PHASES.RISK,
  HINTS: GAME_PHASES.HINTS,
  FINISHED: GAME_PHASES.FINISHED,

  // Legacy phase names kept for compatibility with old room docs.
  WAITING_PHOTO_READY: "waiting_photo_ready",
  PHOTO_LOCATION: "photo_location",
  PHOTO_EVENT: "photo_event",
  PHOTO_PERSON: "photo_person"
});

const LEGACY_PHOTO_PHASES = new Set([
  ROOM_PHASES.PHOTO_LOCATION,
  ROOM_PHASES.PHOTO_EVENT,
  ROOM_PHASES.PHOTO_PERSON
]);

const MANUAL_ROUND_MAX_POINTS = Number(SCORE_CONFIG.EXTRA_MAX || 200);

function nowIso() {
  return new Date().toISOString();
}

function toNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function toTeamId(teamId) {
  return String(teamId || "");
}

function getLegacyTeamKey(teamId) {
  return `team_${toTeamId(teamId)}`;
}

function getMapValueByTeamId(map, teamId) {
  const safeMap = map || {};
  const key = toTeamId(teamId);

  if (Object.prototype.hasOwnProperty.call(safeMap, key)) {
    return safeMap[key];
  }

  const legacyKey = getLegacyTeamKey(teamId);
  if (Object.prototype.hasOwnProperty.call(safeMap, legacyKey)) {
    return safeMap[legacyKey];
  }

  return null;
}

function setMapValueByTeamId(map, teamId, value) {
  const key = toTeamId(teamId);
  const legacyKey = getLegacyTeamKey(teamId);

  // New schema writes by plain teamId.
  map[key] = value;

  // Remove legacy mirror key when present.
  if (Object.prototype.hasOwnProperty.call(map, legacyKey)) {
    delete map[legacyKey];
  }
}

function normalizePlayer(player, index = 0) {
  const playerId = String(player?.playerId || player?.id || `player_${index}`);

  return {
    id: playerId,
    playerId,
    name: String(player?.name || "").trim() || `Player ${index + 1}`,
    avatarUrl: String(player?.avatarUrl || "").trim() || "/assets/brand/vsr.png",
    isCaptain: Boolean(player?.isCaptain),
    joinedAt: player?.joinedAt || nowIso()
  };
}

function normalizeTeam(team, index = 0) {
  const teamId = String(team?.teamId || team?.id || index + 1);
  const players = Array.isArray(team?.players)
    ? team.players.map((player, playerIndex) => normalizePlayer(player, playerIndex))
    : [];

  let captainPlayerId = String(team?.captainPlayerId || "");

  if (!captainPlayerId && players.length > 0) {
    const explicitCaptain = players.find((player) => player.isCaptain);
    captainPlayerId = explicitCaptain?.playerId || players[0].playerId;
  }

  const normalizedPlayers = players.map((player) => ({
    ...player,
    isCaptain: String(player.playerId) === String(captainPlayerId)
  }));

  return {
    ...team,
    id: teamId,
    teamId,
    name: team?.name || `Team ${teamId}`,
    score: Number(team?.score || 0),
    status: team?.status || ROOM_STATUSES.LOBBY,
    captainPlayerId,
    players: normalizedPlayers
  };
}

function getRoomGamePhase(room) {
  const raw = String(room?.gamePhase || room?.phase || GAME_PHASES.TEXT);

  if (LEGACY_PHOTO_PHASES.has(raw)) {
    return GAME_PHASES.PHOTO;
  }

  if (raw === ROOM_PHASES.WAITING_PHOTO_READY) {
    return GAME_PHASES.TEXT;
  }

  const allowed = new Set(Object.values(GAME_PHASES));
  if (allowed.has(raw)) {
    return raw;
  }

  return GAME_PHASES.TEXT;
}

function flattenTeamQuestionSet(teamQuestionSet) {
  if (!teamQuestionSet || typeof teamQuestionSet !== "object") {
    return [];
  }

  if (Array.isArray(teamQuestionSet.textQuestions)) {
    return teamQuestionSet.textQuestions;
  }

  return [
    ...(Array.isArray(teamQuestionSet.easy) ? teamQuestionSet.easy : []),
    ...(Array.isArray(teamQuestionSet.medium) ? teamQuestionSet.medium : []),
    ...(Array.isArray(teamQuestionSet.hard) ? teamQuestionSet.hard : [])
  ];
}

function getTeamQuestionSet(room, teamId) {
  const questionSets = room?.teamQuestionSets || {};
  return (
    getMapValueByTeamId(questionSets, teamId) ||
    questionSets[Number(toTeamId(teamId))] ||
    null
  );
}

function normalizeTeamQuestionSetsForRoom({ teamQuestionSets, activeTeams = [], photoRounds = [] }) {
  const source = teamQuestionSets && typeof teamQuestionSets === "object" ? teamQuestionSets : {};
  const normalized = {};

  const normalizedPhotoRounds = (Array.isArray(photoRounds) ? photoRounds : []).map((round, roundIndex) => {
    return {
      roundIndex,
      key: String(round?.key || `round_${roundIndex}`),
      title: String(round?.title || ""),
      questions: Array.isArray(round?.questions) ? round.questions : []
    };
  });

  activeTeams.forEach((team) => {
    const teamId = toTeamId(team?.id || team?.teamId);
    const rawSet = getMapValueByTeamId(source, teamId) || source[Number(teamId)] || {};
    const easy = Array.isArray(rawSet.easy) ? rawSet.easy : [];
    const medium = Array.isArray(rawSet.medium) ? rawSet.medium : [];
    const hard = Array.isArray(rawSet.hard) ? rawSet.hard : [];

    const textQuestions = Array.isArray(rawSet.textQuestions)
      ? rawSet.textQuestions
      : [...easy, ...medium, ...hard];
    const rawPhotoRounds = Array.isArray(rawSet.photoRounds) ? rawSet.photoRounds : [];
    const rawRoundsHaveQuestions = rawPhotoRounds.length > 0 &&
      rawPhotoRounds.every((round) => Array.isArray(round?.questions));

    normalized[teamId] = {
      ...rawSet,
      easy,
      medium,
      hard,
      textQuestions,
      photoRounds: rawRoundsHaveQuestions ? rawPhotoRounds : normalizedPhotoRounds,
      totalTextQuestions: textQuestions.length
    };
  });

  return normalized;
}

function resolveQuestionId(room, teamId, questionIndex) {
  const questions = flattenTeamQuestionSet(getTeamQuestionSet(room, teamId));
  const safeIndex = toNumber(questionIndex, 0);
  return String(questions[safeIndex]?.id || "");
}

function getActiveTeamsFromRoom(room) {
  if (Array.isArray(room?.activeTeams) && room.activeTeams.length > 0) {
    return room.activeTeams.map((team, index) => normalizeTeam(team, index));
  }

  const teams = Array.isArray(room?.teams) ? room.teams : [];
  return teams
    .map((team, index) => normalizeTeam(team, index))
    .filter((team) => (team.players || []).length > 0);
}

function buildDefaultTeamProgress({ team, textQuestionCount = 0, phase = GAME_PHASES.TEXT, room }) {
  const totalTextQuestions = Math.max(0, toNumber(textQuestionCount, 0));

  return {
    teamId: toTeamId(team?.teamId || team?.id || ""),
    teamName: String(team?.name || ""),
    score: Number(team?.score || 0),
    phase,
    currentPhase: phase,
    currentQuestionIndex: 0,
    currentTextIndex: 0,
    currentQuestionId: resolveQuestionId(room, team?.teamId || team?.id || "", 0),
    textCompletedCount: 0,
    textAnsweredCount: 0,
    totalTextQuestions,
    isReadyForNextPhase: false,
    waitingForTeams: false,
    status: "playing",
    lastAnswer: null,
    lastAnswerCorrect: null,
    lastPoints: 0,
    submittedAt: null,
    updatedAt: nowIso(),
    captainOnly: true,
    awaitingAllPlayerAnswers: false,
    totalTeamPlayers: Number((team?.players || []).length || 0),
    answeredPlayerIds: [],
    playerResponses: {},
    sharedAnswerBuckets: {},

    // Compatibility + phase-specific helpers
    textDone: false,
    textCompleted: false,
    waitingForPhotoRounds: false,
    waitingForHost: false,
    photoRoundIndex: 0,
    photoQuestionIndex: 0,
    currentPhotoRoundIndex: 0,
    currentPhotoQuestionIndex: 0,
    answered: false,
    waiting: false,
    lastResult: null,
    submittedAnswer: null,
    finished: false,
    lastFeedback: null
  };
}

function getTeamProgress(room, teamId, fallbackTextCount = 0) {
  const progress = getMapValueByTeamId(room?.teamProgress || {}, teamId);

  if (progress) {
    return progress;
  }

  const allTeams = Array.isArray(room?.teams) ? room.teams : [];
  const team = allTeams
    .map((item, index) => normalizeTeam(item, index))
    .find((item) => toTeamId(item.id) === toTeamId(teamId));

  return buildDefaultTeamProgress({
    team: team || { id: teamId, teamId, name: `Team ${teamId}`, score: 0 },
    textQuestionCount: fallbackTextCount,
    room
  });
}

function getTeamScore(room, teamId, progressFallback = null) {
  const scoreValue = getMapValueByTeamId(room?.scores || {}, teamId);

  if (scoreValue !== null && Number.isFinite(Number(scoreValue))) {
    return Number(scoreValue);
  }

  if (progressFallback && Number.isFinite(Number(progressFallback.score))) {
    return Number(progressFallback.score);
  }

  return 0;
}

function mergeTeamsWithProgress(teams, scores, teamProgress) {
  const safeTeams = Array.isArray(teams) ? teams : [];

  return safeTeams.map((team, index) => {
    const normalized = normalizeTeam(team, index);
    const progress = getMapValueByTeamId(teamProgress, normalized.id) || null;
    const score = getMapValueByTeamId(scores, normalized.id);

    let teamStatus = normalized.status || ROOM_STATUSES.LOBBY;
    if (progress?.finished) {
      teamStatus = ROOM_STATUSES.FINISHED;
    } else if (progress?.waitingForHost || progress?.status === "submitted") {
      teamStatus = "submitted";
    } else if (progress?.waitingForTeams) {
      teamStatus = "waiting";
    } else if (progress?.status === "playing" || progress?.status === "answering") {
      teamStatus = "playing";
    }

    return {
      ...normalized,
      score: Number(score ?? progress?.score ?? normalized.score ?? 0),
      status: teamStatus
    };
  });
}

function getWinnerFromScores(scores, activeTeams) {
  const safeTeams = Array.isArray(activeTeams) ? activeTeams : [];
  const entries = safeTeams.map((team) => {
    const teamId = toTeamId(team.id || team.teamId);
    const score = Number(getMapValueByTeamId(scores || {}, teamId) || 0);

    return {
      teamId,
      teamName: team.name || `Team ${teamId}`,
      score
    };
  });

  if (entries.length === 0) {
    return null;
  }

  entries.sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
  return entries[0];
}

function buildFinalResults({ room, activeTeams, scores, teamProgress }) {
  const safeTeams = Array.isArray(activeTeams) ? activeTeams : [];

  return safeTeams
    .map((team) => {
      const teamId = toTeamId(team.id || team.teamId);
      const progress =
        getMapValueByTeamId(teamProgress || {}, teamId) ||
        getTeamProgress(room, teamId, 0);
      const score = Number(
        getMapValueByTeamId(scores || {}, teamId) ??
          progress?.score ??
          0
      );
      const players = Array.isArray(team.players) ? team.players : [];
      const captainPlayerId = String(
        team.captainPlayerId ||
          players.find((player) => player?.isCaptain)?.playerId ||
          players.find((player) => player?.isCaptain)?.id ||
          ""
      );

      const normalizedPlayers = players.map((player) => {
        const playerId = String(player?.playerId || player?.id || "");
        return {
          id: playerId,
          playerId,
          name: String(player?.name || "").trim(),
          avatarUrl: String(player?.avatarUrl || "").trim() || "/assets/brand/vsr.png",
          isCaptain: playerId === captainPlayerId
        };
      });

      return {
        teamId,
        teamName: String(team.name || `Team ${teamId}`),
        score,
        textCompleted: Number(
          progress?.textCompletedCount ??
            progress?.textAnsweredCount ??
            0
        ),
        totalTextQuestions: Number(progress?.totalTextQuestions || 0),
        phase: String(progress?.phase || getRoomGamePhase(room)),
        status: String(progress?.status || "finished"),
        players: normalizedPlayers,
        captainId: captainPlayerId
      };
    })
    .sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
    .map((entry, index) => ({
      ...entry,
      rank: index + 1
    }));
}

function allTeamsCompletedText(activeTeams, teamProgress) {
  const safeTeams = Array.isArray(activeTeams) ? activeTeams : [];

  if (safeTeams.length === 0) {
    return false;
  }

  return safeTeams.every((team) => {
    const progress = getMapValueByTeamId(teamProgress, team.id);

    if (!progress) {
      return false;
    }

    return Boolean(
      progress.isReadyForNextPhase ||
      progress.textDone ||
      progress.textCompleted ||
      (Number(progress.totalTextQuestions || 0) > 0 &&
        Number(progress.textCompletedCount || 0) >= Number(progress.totalTextQuestions || 0))
    );
  });
}

function getCurrentPhotoIndexes(room, inputRoundIndex, inputQuestionIndex) {
  const roundIndex = Number.isFinite(Number(inputRoundIndex))
    ? Number(inputRoundIndex)
    : Number(room?.currentPhotoRound ?? room?.currentPhotoRoundIndex ?? 0);

  const questionIndex = Number.isFinite(Number(inputQuestionIndex))
    ? Number(inputQuestionIndex)
    : Number(room?.currentPhotoQuestionIndex ?? room?.currentPhotoQuestionIndexLegacy ?? 0);

  return {
    roundIndex: Math.max(0, roundIndex),
    questionIndex: Math.max(0, questionIndex)
  };
}

function resolveNextPhotoState(room, roundIndex, questionIndex) {
  const rounds = Array.isArray(room?.photoRounds) ? room.photoRounds : [];

  if (rounds.length === 0) {
    return {
      gamePhase: GAME_PHASES.FINISHED,
      status: ROOM_STATUSES.FINISHED,
      currentPhotoRound: 0,
      currentPhotoQuestionIndex: 0,
      finished: true
    };
  }

  const safeRoundIndex = Math.max(0, Number(roundIndex || 0));
  const safeQuestionIndex = Math.max(0, Number(questionIndex || 0));

  let nextRound = safeRoundIndex;
  let nextQuestion = safeQuestionIndex + 1;

  const currentRoundQuestionCount = Array.isArray(rounds[safeRoundIndex]?.questions)
    ? rounds[safeRoundIndex].questions.length
    : 0;

  if (nextQuestion >= currentRoundQuestionCount) {
    nextRound += 1;
    nextQuestion = 0;
  }

  if (nextRound >= rounds.length) {
    return {
      gamePhase: GAME_PHASES.FINISHED,
      status: ROOM_STATUSES.FINISHED,
      currentPhotoRound: Math.max(rounds.length - 1, 0),
      currentPhotoQuestionIndex: Math.max(currentRoundQuestionCount - 1, 0),
      finished: true
    };
  }

  return {
    gamePhase: GAME_PHASES.PHOTO,
    status: ROOM_STATUSES.STARTED,
    currentPhotoRound: nextRound,
    currentPhotoQuestionIndex: nextQuestion,
    finished: false
  };
}

function createPhotoRoundPointsMap(activeTeams, selectedCorrectTeamIds) {
  const activeTeamIds = (Array.isArray(activeTeams) ? activeTeams : []).map((team) => toTeamId(team.id));
  const uniqueSelected = [...new Set((selectedCorrectTeamIds || []).map((teamId) => toTeamId(teamId)))];
  const validSelected = uniqueSelected.filter((teamId) => activeTeamIds.includes(teamId));

  if (validSelected.length === 0) {
    return {};
  }

  const fullPoints = calculateManualRoundScore({ result: "correct" });
  // Manual/photo rounds are capped by EXTRA_MAX. If multiple teams are correct,
  // points are distributed equally to keep total round weight consistent.
  const sharedPoints = Math.floor(fullPoints / validSelected.length);
  const safeSharedPoints = clamp(sharedPoints, 0, MANUAL_ROUND_MAX_POINTS);

  return validSelected.reduce((acc, teamId) => {
    acc[teamId] = safeSharedPoints;
    return acc;
  }, {});
}

export function getTeamScoreKey(teamId) {
  return toTeamId(teamId);
}

export function getPhotoAnswerKey(roundIndex, questionIndex) {
  const safeRoundIndex = Math.max(0, toNumber(roundIndex, 0));
  const safeQuestionIndex = Math.max(0, toNumber(questionIndex, 0));
  return `round_${safeRoundIndex}_question_${safeQuestionIndex}`;
}

export function createInitialGameState({ activeTeams, textQuestionCount, teamQuestionSets }) {
  const safeTeams = Array.isArray(activeTeams) ? activeTeams.map((team, index) => normalizeTeam(team, index)) : [];
  const safeTextCount = Math.max(0, toNumber(textQuestionCount, 0));

  const scores = {};
  const teamProgress = {};

  safeTeams.forEach((team) => {
    const teamId = toTeamId(team.id);

    setMapValueByTeamId(scores, teamId, 0);

    const progress = buildDefaultTeamProgress({
      team,
      textQuestionCount:
        safeTextCount ||
        flattenTeamQuestionSet(
          teamQuestionSets?.[toTeamId(team.id)] || teamQuestionSets?.[Number(toTeamId(team.id))]
        ).length,
      phase: GAME_PHASES.TEXT,
      room: {
        teamQuestionSets
      }
    });

    setMapValueByTeamId(teamProgress, teamId, progress);
  });

  return { scores, teamProgress };
}

export async function initializeTeamProgress({
  roomCode,
  activeTeams,
  teams,
  teamQuestionSets,
  photoRounds,
  textQuestionCount
}) {
  const cleanCode = String(roomCode || "").toUpperCase();
  const roomRef = doc(db, "rooms", cleanCode);

  return runTransaction(db, async (transaction) => {
    const roomSnap = await transaction.get(roomRef);

    if (!roomSnap.exists()) {
      throw new Error("Room not found.");
    }

    const room = roomSnap.data();

    const roomTeams = Array.isArray(teams) && teams.length > 0
      ? teams
      : (Array.isArray(room.teams) ? room.teams : []);

    const normalizedTeams = roomTeams.map((team, index) => normalizeTeam(team, index));

    const activeTeamSource = Array.isArray(activeTeams) && activeTeams.length > 0
      ? activeTeams
      : normalizedTeams.filter((team) => (team.players || []).length > 0);

    const activeIds = new Set(activeTeamSource.map((team) => toTeamId(team.id || team.teamId)));
    const normalizedActiveTeams = normalizedTeams
      .filter((team) => activeIds.has(toTeamId(team.id)))
      .filter((team) => (team.players || []).length > 0);

    if (normalizedActiveTeams.length === 0) {
      throw new Error("No active teams to start game.");
    }

    const normalizedTeamQuestionSets = normalizeTeamQuestionSetsForRoom({
      teamQuestionSets,
      activeTeams: normalizedActiveTeams,
      photoRounds
    });

    const safeTextCount = Math.max(0, toNumber(textQuestionCount, 0));
    const { scores, teamProgress } = createInitialGameState({
      activeTeams: normalizedActiveTeams,
      textQuestionCount: safeTextCount,
      teamQuestionSets: normalizedTeamQuestionSets
    });
    const enabledRounds = {
      ...DEFAULT_ENABLED_ROUNDS,
      ...(room.enabledRounds || {}),
      ...(room.roundSelection || {}),
      ...(room.settings?.enabledRounds || {}),
      ...(room.settings?.roundSelection || {})
    };

    const mergedTeams = mergeTeamsWithProgress(
      normalizedTeams.map((team) => ({
        ...team,
        status: activeIds.has(toTeamId(team.id)) ? ROOM_STATUSES.STARTED : ROOM_STATUSES.LOBBY
      })),
      scores,
      teamProgress
    );

    transaction.update(roomRef, {
      status: ROOM_STATUSES.STARTED,
      gameStatus: "running",
      gamePhase: GAME_PHASES.TEXT,
      phase: GAME_PHASES.TEXT,
      activeRound: GAME_PHASES.TEXT,

      activeTeams: normalizedActiveTeams,
      teams: mergedTeams,
      teamQuestionSets: normalizedTeamQuestionSets,
      photoRounds,
      enabledRounds,
      roundSelection: enabledRounds,
      roundDefinitionsSnapshot: ROUND_DEFINITIONS,

      currentPhotoRound: 0,
      currentPhotoQuestionIndex: 0,
      currentPhotoRoundIndex: 0,
      currentPhotoQuestionIndexLegacy: 0,

      photoSubmissions: {},
      photoAnswers: {},
      hostDecision: null,
      playerRoundResponses: {},
      currentPlayerRoundQuestionId: null,

      scores,
      teamProgress,
      winner: null,
      finishedAt: null,
      startedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    return {
      scores,
      teamProgress,
      activeTeams: normalizedActiveTeams
    };
  });
}

export async function recoverTeamProgress({ roomCode, teamId }) {
  const cleanCode = String(roomCode || "").toUpperCase();
  const cleanTeamId = toTeamId(teamId);
  const roomRef = doc(db, "rooms", cleanCode);

  return runTransaction(db, async (transaction) => {
    const roomSnap = await transaction.get(roomRef);

    if (!roomSnap.exists()) {
      throw new Error("Room not found.");
    }

    const room = roomSnap.data();
    const roomGameStatus = String(room.gameStatus || "").toLowerCase();
    const roomIsStarted =
      room.status === ROOM_STATUSES.STARTED ||
      room.status === ROOM_STATUSES.PAUSED ||
      room.status === ROOM_STATUSES.STOPPED ||
      room.status === ROOM_STATUSES.FINISHED ||
      roomGameStatus === "running" ||
      roomGameStatus === "playing" ||
      roomGameStatus === "paused" ||
      roomGameStatus === "stopped" ||
      roomGameStatus === "finished";

    if (!roomIsStarted) {
      return null;
    }

    const existing = getMapValueByTeamId(room.teamProgress || {}, cleanTeamId);
    if (existing) {
      return existing;
    }

    const activeTeams = getActiveTeamsFromRoom(room);
    const fallbackTeams = Array.isArray(room.teams) ? room.teams.map((team, index) => normalizeTeam(team, index)) : [];
    const team =
      activeTeams.find((item) => toTeamId(item.id || item.teamId) === cleanTeamId) ||
      fallbackTeams.find((item) => toTeamId(item.id || item.teamId) === cleanTeamId) ||
      {
        id: cleanTeamId,
        teamId: cleanTeamId,
        name: `Team ${cleanTeamId}`,
        score: 0,
        players: []
      };

    const teamQuestionSet = getTeamQuestionSet(room, cleanTeamId);
    const textTotalCount = flattenTeamQuestionSet(teamQuestionSet).length;
    const currentPhase = getRoomGamePhase(room);

    const recoveredProgress = buildDefaultTeamProgress({
      team,
      textQuestionCount: textTotalCount,
      phase: currentPhase,
      room
    });

    recoveredProgress.currentPhase = currentPhase;
    recoveredProgress.phase = currentPhase;
    recoveredProgress.score = Number(getTeamScore(room, cleanTeamId, recoveredProgress));
    recoveredProgress.totalTextQuestions = Number(textTotalCount || recoveredProgress.totalTextQuestions || 0);
    recoveredProgress.currentQuestionId = resolveQuestionId(
      room,
      cleanTeamId,
      Number(recoveredProgress.currentQuestionIndex || 0)
    );
    recoveredProgress.updatedAt = nowIso();

    if (currentPhase === GAME_PHASES.PHOTO) {
      const roundIndex = Number(room.currentPhotoRound ?? room.currentPhotoRoundIndex ?? 0);
      const questionIndex = Number(room.currentPhotoQuestionIndex ?? room.currentPhotoQuestionIndexLegacy ?? 0);

      recoveredProgress.status = "waiting";
      recoveredProgress.currentPhotoRoundIndex = roundIndex;
      recoveredProgress.currentPhotoQuestionIndex = questionIndex;
      recoveredProgress.photoRoundIndex = roundIndex;
      recoveredProgress.photoQuestionIndex = questionIndex;
      recoveredProgress.waitingForHost = false;
      recoveredProgress.waitingForTeams = false;
      recoveredProgress.waiting = false;
      recoveredProgress.answered = false;
    }

    if (currentPhase === GAME_PHASES.FINISHED || room.status === ROOM_STATUSES.FINISHED) {
      recoveredProgress.status = "finished";
      recoveredProgress.finished = true;
      recoveredProgress.waiting = false;
      recoveredProgress.waitingForHost = false;
      recoveredProgress.waitingForTeams = false;
    }

    const scores = { ...(room.scores || {}) };
    const teamProgress = { ...(room.teamProgress || {}) };
    setMapValueByTeamId(scores, cleanTeamId, Number(recoveredProgress.score || 0));
    setMapValueByTeamId(teamProgress, cleanTeamId, recoveredProgress);

    const mergedTeams = mergeTeamsWithProgress(room.teams, scores, teamProgress);

    transaction.update(roomRef, {
      scores,
      teamProgress,
      teams: mergedTeams,
      updatedAt: serverTimestamp()
    });

    return recoveredProgress;
  });
}

export async function updateTeamTextAnswer({
  roomCode,
  teamId,
  answer,
  isCorrect,
  earnedPoints,
  questionIndex,
  answeredCount,
  textTotalCount,
  feedbackTitle,
  feedbackText
}) {
  const roomRef = doc(db, "rooms", String(roomCode || "").toUpperCase());

  return runTransaction(db, async (transaction) => {
    const roomSnap = await transaction.get(roomRef);

    if (!roomSnap.exists()) {
      throw new Error("Room not found.");
    }

    const room = roomSnap.data();

    if (
      room.status === ROOM_STATUSES.PAUSED ||
      room.status === ROOM_STATUSES.STOPPED ||
      room.status === ROOM_STATUSES.FINISHED ||
      room.gameStatus === "paused" ||
      room.gameStatus === "stopped" ||
      room.gameStatus === "finished"
    ) {
      throw new Error("Game is not active.");
    }

    const activeTeams = getActiveTeamsFromRoom(room);
    const safeTotal = Math.max(0, toNumber(textTotalCount, 0));

    const scores = { ...(room.scores || {}) };
    const teamProgress = { ...(room.teamProgress || {}) };

    const existingProgress = getTeamProgress(room, teamId, safeTotal);
    const safeQuestionIndex = Math.max(0, toNumber(questionIndex, existingProgress.currentQuestionIndex || 0));

    const safePoints = clamp(toNumber(earnedPoints, 0), 0, Number(SCORE_CONFIG.REGULAR_MAX || 100));

    const alreadySubmittedThisQuestion =
      Number(existingProgress.currentQuestionIndex || 0) === safeQuestionIndex &&
      existingProgress.status === "submitted" &&
      Boolean(existingProgress.submittedAt);

    const scoreDelta = alreadySubmittedThisQuestion ? 0 : safePoints;

    const currentScore = getTeamScore(room, teamId, existingProgress);
    const nextScore = currentScore + scoreDelta;

    const nextCompletedCount = Math.max(
      Number(existingProgress.textCompletedCount || 0),
      Math.max(1, toNumber(answeredCount, Number(existingProgress.textCompletedCount || 0) + (alreadySubmittedThisQuestion ? 0 : 1)))
    );

    const totalQuestions = safeTotal > 0
      ? safeTotal
      : Math.max(0, toNumber(existingProgress.totalTextQuestions, 0));

    const isLastTextQuestion = totalQuestions > 0 && nextCompletedCount >= totalQuestions;

    const nextProgress = {
      ...existingProgress,
      teamId: toTeamId(teamId),
      teamName: existingProgress.teamName || `Team ${toTeamId(teamId)}`,
      score: nextScore,
      phase: GAME_PHASES.TEXT,
      status: isLastTextQuestion ? "waiting" : "submitted",
      currentQuestionIndex: safeQuestionIndex,
      currentTextIndex: safeQuestionIndex,
      currentQuestionId: resolveQuestionId(room, teamId, safeQuestionIndex),
      textCompletedCount: nextCompletedCount,
      textAnsweredCount: nextCompletedCount,
      totalTextQuestions: totalQuestions,
      isReadyForNextPhase: isLastTextQuestion,
      waitingForTeams: isLastTextQuestion,
      waiting: isLastTextQuestion,
      answered: true,
      lastAnswer: String(answer || "").trim(),
      lastAnswerCorrect: Boolean(isCorrect),
      lastResult: Boolean(isCorrect),
      lastPoints: scoreDelta,
      submittedAt: nowIso(),
      updatedAt: nowIso(),

      // Compatibility fields
      textDone: isLastTextQuestion,
      textCompleted: isLastTextQuestion,
      waitingForPhotoRounds: isLastTextQuestion,
      waitingForHost: false,
      submittedAnswer: "",
      lastFeedback: {
        type: isCorrect ? "correct" : "wrong",
        title: feedbackTitle || (isCorrect ? "Correct" : "Wrong"),
        text: feedbackText || "",
        points: scoreDelta,
        questionIndex: safeQuestionIndex,
        createdAt: nowIso()
      }
    };

    setMapValueByTeamId(scores, teamId, nextScore);
    setMapValueByTeamId(teamProgress, teamId, nextProgress);

    const allTextDone = allTeamsCompletedText(activeTeams, teamProgress);

    const updateData = {
      scores,
      teamProgress,
      gameStatus: "running",
      activeRound: GAME_PHASES.TEXT,
      updatedAt: serverTimestamp()
    };

    if (allTextDone) {
      const rounds = Array.isArray(room.photoRounds) ? room.photoRounds : [];

      if (rounds.length > 0) {
        updateData.gamePhase = GAME_PHASES.PHOTO;
        updateData.phase = GAME_PHASES.PHOTO;
        updateData.activeRound = GAME_PHASES.PHOTO;
        updateData.currentPhotoRound = 0;
        updateData.currentPhotoQuestionIndex = 0;
        updateData.currentPhotoRoundIndex = 0;
        updateData.currentPhotoQuestionIndexLegacy = 0;

        activeTeams.forEach((team) => {
          const progress = getMapValueByTeamId(teamProgress, team.id);

          if (!progress) {
            return;
          }

          setMapValueByTeamId(teamProgress, team.id, {
            ...progress,
            phase: GAME_PHASES.PHOTO,
            status: "waiting",
            waitingForTeams: false,
            waitingForHost: false,
            photoRoundIndex: 0,
            photoQuestionIndex: 0,
            currentPhotoRoundIndex: 0,
            currentPhotoQuestionIndex: 0,
            waiting: false,
            answered: false,
            updatedAt: nowIso()
          });
        });
      } else {
        const winner = getWinnerFromScores(scores, activeTeams);

        updateData.status = ROOM_STATUSES.FINISHED;
        updateData.gameStatus = "finished";
        updateData.gamePhase = GAME_PHASES.FINISHED;
        updateData.phase = GAME_PHASES.FINISHED;
        updateData.activeRound = GAME_PHASES.FINISHED;
        updateData.finishedAt = serverTimestamp();
        updateData.winner = winner;

        activeTeams.forEach((team) => {
          const progress = getMapValueByTeamId(teamProgress, team.id);

          if (!progress) {
            return;
          }

          setMapValueByTeamId(teamProgress, team.id, {
            ...progress,
            finished: true,
            phase: GAME_PHASES.FINISHED,
            status: "finished",
            waitingForTeams: false,
            waitingForHost: false,
            waiting: false,
            answered: false,
            updatedAt: nowIso()
          });
        });
      }
    }

    const mergedTeams = mergeTeamsWithProgress(room.teams, scores, teamProgress);
    updateData.teams = mergedTeams;

    transaction.update(roomRef, updateData);

    return {
      teamProgress: nextProgress,
      movedToPhotoPhase: allTextDone
    };
  });
}

export async function advanceTeamTextQuestion({
  roomCode,
  teamId,
  nextQuestionIndex
}) {
  const roomRef = doc(db, "rooms", String(roomCode || "").toUpperCase());

  await runTransaction(db, async (transaction) => {
    const roomSnap = await transaction.get(roomRef);

    if (!roomSnap.exists()) {
      throw new Error("Room not found.");
    }

    const room = roomSnap.data();

    if (
      getRoomGamePhase(room) !== GAME_PHASES.TEXT ||
      room.status === ROOM_STATUSES.PAUSED ||
      room.status === ROOM_STATUSES.STOPPED ||
      room.status === ROOM_STATUSES.FINISHED ||
      room.gameStatus === "paused" ||
      room.gameStatus === "stopped" ||
      room.gameStatus === "finished"
    ) {
      return;
    }

    const teamProgress = { ...(room.teamProgress || {}) };
    const scores = { ...(room.scores || {}) };

    const existingProgress = getTeamProgress(room, teamId, 0);

    if (existingProgress.isReadyForNextPhase || existingProgress.textDone || existingProgress.textCompleted) {
      return;
    }

    const safeNextIndex = Math.max(0, toNumber(nextQuestionIndex, existingProgress.currentQuestionIndex || 0));

    const nextProgress = {
      ...existingProgress,
      phase: GAME_PHASES.TEXT,
      status: "playing",
      currentQuestionIndex: safeNextIndex,
      currentTextIndex: safeNextIndex,
      currentQuestionId: resolveQuestionId(room, teamId, safeNextIndex),
      waiting: false,
      answered: false,
      updatedAt: nowIso(),
      lastFeedback: null,
      lastPoints: 0
    };

    setMapValueByTeamId(teamProgress, teamId, nextProgress);

    const mergedTeams = mergeTeamsWithProgress(room.teams, scores, teamProgress);

    transaction.update(roomRef, {
      teamProgress,
      teams: mergedTeams,
      gameStatus: "running",
      activeRound: GAME_PHASES.TEXT,
      updatedAt: serverTimestamp()
    });
  });
}

export async function markTeamTextDone({ roomCode, teamId }) {
  const roomRef = doc(db, "rooms", String(roomCode || "").toUpperCase());

  return runTransaction(db, async (transaction) => {
    const roomSnap = await transaction.get(roomRef);

    if (!roomSnap.exists()) {
      throw new Error("Room not found.");
    }

    const room = roomSnap.data();

    if (
      room.status === ROOM_STATUSES.PAUSED ||
      room.status === ROOM_STATUSES.STOPPED ||
      room.status === ROOM_STATUSES.FINISHED ||
      room.gameStatus === "paused" ||
      room.gameStatus === "stopped" ||
      room.gameStatus === "finished"
    ) {
      throw new Error("Game is not active.");
    }

    const activeTeams = getActiveTeamsFromRoom(room);

    const teamProgress = { ...(room.teamProgress || {}) };
    const scores = { ...(room.scores || {}) };

    const existing = getTeamProgress(room, teamId, 0);

    const doneProgress = {
      ...existing,
      phase: GAME_PHASES.TEXT,
      status: "waiting",
      isReadyForNextPhase: true,
      waitingForTeams: true,
      waiting: true,
      answered: true,
      lastResult: existing.lastAnswerCorrect ?? null,
      textDone: true,
      textCompleted: true,
      waitingForPhotoRounds: true,
      updatedAt: nowIso()
    };

    setMapValueByTeamId(teamProgress, teamId, doneProgress);
    setMapValueByTeamId(scores, teamId, getTeamScore(room, teamId, doneProgress));

    const allTextDone = allTeamsCompletedText(activeTeams, teamProgress);

    const updateData = {
      teamProgress,
      scores,
      gameStatus: "running",
      activeRound: GAME_PHASES.TEXT,
      updatedAt: serverTimestamp()
    };

    if (allTextDone) {
      const rounds = Array.isArray(room.photoRounds) ? room.photoRounds : [];

      if (rounds.length > 0) {
        updateData.gamePhase = GAME_PHASES.PHOTO;
        updateData.phase = GAME_PHASES.PHOTO;
        updateData.activeRound = GAME_PHASES.PHOTO;
        updateData.currentPhotoRound = 0;
        updateData.currentPhotoQuestionIndex = 0;
        updateData.currentPhotoRoundIndex = 0;
        updateData.currentPhotoQuestionIndexLegacy = 0;

        activeTeams.forEach((team) => {
          const progress = getMapValueByTeamId(teamProgress, team.id);

          if (!progress) {
            return;
          }

          setMapValueByTeamId(teamProgress, team.id, {
            ...progress,
            phase: GAME_PHASES.PHOTO,
            status: "waiting",
            waitingForTeams: false,
            waitingForHost: false,
            photoRoundIndex: 0,
            photoQuestionIndex: 0,
            currentPhotoRoundIndex: 0,
            currentPhotoQuestionIndex: 0,
            waiting: false,
            answered: false,
            updatedAt: nowIso()
          });
        });
      }
    }

    const mergedTeams = mergeTeamsWithProgress(room.teams, scores, teamProgress);
    updateData.teams = mergedTeams;

    transaction.update(roomRef, updateData);

    return {
      movedToPhotoPhase: allTextDone,
      phase: updateData.gamePhase || getRoomGamePhase(room)
    };
  });
}

export async function submitPhotoAnswer({
  roomCode,
  teamId,
  roundIndex,
  questionIndex,
  answer,
  submittedBy
}) {
  const roomRef = doc(db, "rooms", String(roomCode || "").toUpperCase());

  return runTransaction(db, async (transaction) => {
    const roomSnap = await transaction.get(roomRef);

    if (!roomSnap.exists()) {
      throw new Error("Room not found.");
    }

    const room = roomSnap.data();

    if (getRoomGamePhase(room) !== GAME_PHASES.PHOTO) {
      throw new Error("Photo phase is not active.");
    }

    if (
      room.status === ROOM_STATUSES.PAUSED ||
      room.status === ROOM_STATUSES.STOPPED ||
      room.status === ROOM_STATUSES.FINISHED ||
      room.gameStatus === "paused" ||
      room.gameStatus === "stopped" ||
      room.gameStatus === "finished"
    ) {
      throw new Error("Room is not in playable state.");
    }

    const { roundIndex: safeRound, questionIndex: safeQuestion } = getCurrentPhotoIndexes(
      room,
      roundIndex,
      questionIndex
    );

    const questionKey = getPhotoAnswerKey(safeRound, safeQuestion);

    const photoSubmissions = {
      ...(room.photoSubmissions || room.photoAnswers || {})
    };

    const questionSubmissions = {
      ...(photoSubmissions[questionKey] || {})
    };

    const cleanAnswer = String(answer || "").trim();

    questionSubmissions[toTeamId(teamId)] = {
      answer: cleanAnswer,
      submittedBy: String(submittedBy || "").trim() || null,
      submittedAt: nowIso(),
      status: "submitted",
      result: "pending",
      pointsAwarded: 0
    };

    photoSubmissions[questionKey] = questionSubmissions;

    const teamProgress = { ...(room.teamProgress || {}) };
    const scores = { ...(room.scores || {}) };
    const existingProgress = getTeamProgress(room, teamId, 0);

    const nextProgress = {
      ...existingProgress,
      phase: GAME_PHASES.PHOTO,
      status: "submitted",
      waitingForHost: true,
      waitingForTeams: false,
      photoRoundIndex: safeRound,
      photoQuestionIndex: safeQuestion,
      currentPhotoRoundIndex: safeRound,
      currentPhotoQuestionIndex: safeQuestion,
      waiting: false,
      answered: true,
      lastResult: null,
      submittedAnswer: cleanAnswer,
      lastAnswer: cleanAnswer,
      lastAnswerCorrect: null,
      lastPoints: 0,
      submittedAt: nowIso(),
      updatedAt: nowIso()
    };

    setMapValueByTeamId(teamProgress, teamId, nextProgress);

    const mergedTeams = mergeTeamsWithProgress(room.teams, scores, teamProgress);

    transaction.update(roomRef, {
      photoSubmissions,
      photoAnswers: photoSubmissions,
      teamProgress,
      teams: mergedTeams,
      gameStatus: "running",
      activeRound: GAME_PHASES.PHOTO,
      hostDecision: null,
      updatedAt: serverTimestamp()
    });

    return {
      questionKey,
      submission: questionSubmissions[toTeamId(teamId)]
    };
  });
}

export async function judgePhotoRound({
  roomCode,
  roundIndex,
  questionIndex,
  correctTeamIds
}) {
  const roomRef = doc(db, "rooms", String(roomCode || "").toUpperCase());

  return runTransaction(db, async (transaction) => {
    const roomSnap = await transaction.get(roomRef);

    if (!roomSnap.exists()) {
      throw new Error("Room not found.");
    }

    const room = roomSnap.data();

    if (getRoomGamePhase(room) !== GAME_PHASES.PHOTO) {
      throw new Error("Photo phase is not active.");
    }

    const activeTeams = getActiveTeamsFromRoom(room);

    if (activeTeams.length === 0) {
      throw new Error("No active teams in room.");
    }

    const { roundIndex: safeRound, questionIndex: safeQuestion } = getCurrentPhotoIndexes(
      room,
      roundIndex,
      questionIndex
    );

    const questionKey = getPhotoAnswerKey(safeRound, safeQuestion);

    const photoSubmissions = {
      ...(room.photoSubmissions || room.photoAnswers || {})
    };

    const questionSubmissions = {
      ...(photoSubmissions[questionKey] || {})
    };

    const pointsMap = createPhotoRoundPointsMap(activeTeams, correctTeamIds);

    const scores = { ...(room.scores || {}) };
    const teamProgress = { ...(room.teamProgress || {}) };

    activeTeams.forEach((team) => {
      const teamId = toTeamId(team.id);
      const existingSubmission = questionSubmissions[teamId] || {
        answer: "",
        submittedBy: null,
        submittedAt: null,
        status: "submitted",
        result: "pending",
        pointsAwarded: 0
      };

      const pointsAwarded = Number(pointsMap[teamId] || 0);
      const result = pointsAwarded > 0 ? "correct" : "wrong";

      questionSubmissions[teamId] = {
        ...existingSubmission,
        status: "resolved",
        result,
        pointsAwarded,
        resolvedAt: nowIso()
      };

      const progress = getTeamProgress(room, teamId, 0);
      const previousScore = getTeamScore(room, teamId, progress);
      const nextScore = previousScore + pointsAwarded;

      setMapValueByTeamId(scores, teamId, nextScore);

      setMapValueByTeamId(teamProgress, teamId, {
        ...progress,
        score: nextScore,
        phase: GAME_PHASES.PHOTO,
        status: "waiting",
        waitingForHost: false,
        waitingForTeams: false,
        waiting: true,
        answered: true,
        submittedAnswer: String(existingSubmission.answer || ""),
        lastAnswer: String(existingSubmission.answer || ""),
        lastAnswerCorrect: pointsAwarded > 0,
        lastResult: pointsAwarded > 0 ? "correct" : "wrong",
        lastPoints: pointsAwarded,
        updatedAt: nowIso(),
        lastFeedback: {
          type: pointsAwarded > 0 ? "correct" : "wrong",
          message: pointsAwarded > 0
            ? "სწორია — მიიღეთ ქულა"
            : "არასწორია — ქულა არ დაგერიცხათ",
          points: pointsAwarded,
          roundIndex: safeRound,
          questionIndex: safeQuestion,
          judgedAt: nowIso()
        }
      });
    });

    photoSubmissions[questionKey] = questionSubmissions;

    const nextState = resolveNextPhotoState(room, safeRound, safeQuestion);

    activeTeams.forEach((team) => {
      const teamId = toTeamId(team.id);
      const progress = getMapValueByTeamId(teamProgress, teamId);

      if (!progress) {
        return;
      }

      setMapValueByTeamId(teamProgress, teamId, {
        ...progress,
        phase: nextState.gamePhase,
        status: nextState.finished ? "finished" : "waiting",
        finished: nextState.finished,
        waitingForHost: false,
        waitingForTeams: false,
        photoRoundIndex: nextState.currentPhotoRound,
        photoQuestionIndex: nextState.currentPhotoQuestionIndex,
        currentPhotoRoundIndex: nextState.currentPhotoRound,
        currentPhotoQuestionIndex: nextState.currentPhotoQuestionIndex,
        waiting: !nextState.finished,
        answered: false,
        updatedAt: nowIso()
      });
    });

    const winner = nextState.finished ? getWinnerFromScores(scores, activeTeams) : null;
    const finalResults = nextState.finished
      ? buildFinalResults({
          room,
          activeTeams,
          scores,
          teamProgress
        })
      : null;

    const mergedTeams = mergeTeamsWithProgress(room.teams, scores, teamProgress);

    const updateData = {
      photoSubmissions,
      photoAnswers: photoSubmissions,
      hostDecision: {
        selectedCorrectTeamIds: [...new Set((correctTeamIds || []).map((id) => toTeamId(id)))],
        pointsAwarded: pointsMap,
        roundIndex: safeRound,
        questionIndex: safeQuestion,
        resolvedAt: serverTimestamp()
      },
      scores,
      teamProgress,
      teams: mergedTeams,
      gamePhase: nextState.gamePhase,
      phase: nextState.gamePhase,
      activeRound: nextState.gamePhase,
      status: nextState.status,
      gameStatus: nextState.finished ? "finished" : "running",
      currentPhotoRound: nextState.currentPhotoRound,
      currentPhotoQuestionIndex: nextState.currentPhotoQuestionIndex,
      currentPhotoRoundIndex: nextState.currentPhotoRound,
      currentPhotoQuestionIndexLegacy: nextState.currentPhotoQuestionIndex,
      updatedAt: serverTimestamp()
    };

    if (nextState.finished) {
      updateData.finishedAt = serverTimestamp();
      updateData.winner = winner;
      updateData.results = finalResults;
    }

    transaction.update(roomRef, updateData);

    return {
      nextState,
      pointsMap
    };
  });
}

export async function advanceTeamAfterHostDecision({ roomCode, teamId }) {
  const roomRef = doc(db, "rooms", String(roomCode || "").toUpperCase());

  return runTransaction(db, async (transaction) => {
    const roomSnap = await transaction.get(roomRef);

    if (!roomSnap.exists()) {
      throw new Error("Room not found.");
    }

    const room = roomSnap.data();
    const teamProgress = { ...(room.teamProgress || {}) };
    const scores = { ...(room.scores || {}) };

    const progress = getTeamProgress(room, teamId, 0);
    const roomPhase = getRoomGamePhase(room);

    setMapValueByTeamId(teamProgress, teamId, {
      ...progress,
      waitingForHost: false,
      submittedAnswer: "",
      updatedAt: nowIso(),
      lastFeedbackConsumedAt: nowIso(),
      lastFeedback: null,
      waiting: roomPhase !== GAME_PHASES.FINISHED,
      answered: false,
      status: roomPhase === GAME_PHASES.FINISHED ? "finished" : "waiting"
    });

    const mergedTeams = mergeTeamsWithProgress(room.teams, scores, teamProgress);

    transaction.update(roomRef, {
      teamProgress,
      teams: mergedTeams,
      gameStatus: roomPhase === GAME_PHASES.FINISHED ? "finished" : "running",
      updatedAt: serverTimestamp()
    });
  });
}

export async function finishTeamGame({ roomCode }) {
  const roomRef = doc(db, "rooms", String(roomCode || "").toUpperCase());

  return runTransaction(db, async (transaction) => {
    const roomSnap = await transaction.get(roomRef);

    if (!roomSnap.exists()) {
      throw new Error("Room not found.");
    }

    const room = roomSnap.data();
    const activeTeams = getActiveTeamsFromRoom(room);
    const scores = { ...(room.scores || {}) };
    const teamProgress = { ...(room.teamProgress || {}) };

    activeTeams.forEach((team) => {
      const progress = getTeamProgress(room, team.id, 0);
      setMapValueByTeamId(teamProgress, team.id, {
        ...progress,
        finished: true,
        phase: GAME_PHASES.FINISHED,
        status: "finished",
        waitingForHost: false,
        waitingForTeams: false,
        updatedAt: nowIso()
      });

      setMapValueByTeamId(scores, team.id, getTeamScore(room, team.id, progress));
    });

    const winner = getWinnerFromScores(scores, activeTeams);
    const finalResults = buildFinalResults({
      room,
      activeTeams,
      scores,
      teamProgress
    });
    const mergedTeams = mergeTeamsWithProgress(room.teams, scores, teamProgress);

    transaction.update(roomRef, {
      status: ROOM_STATUSES.FINISHED,
      gameStatus: "finished",
      gamePhase: GAME_PHASES.FINISHED,
      phase: GAME_PHASES.FINISHED,
      activeRound: GAME_PHASES.FINISHED,
      scores,
      teamProgress,
      teams: mergedTeams,
      winner,
      results: finalResults,
      finishedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    return { winner, results: finalResults };
  });
}

export async function getRoomResults(roomCode) {
  const cleanCode = String(roomCode || "").toUpperCase();
  const roomRef = doc(db, "rooms", cleanCode);
  const roomSnap = await getDoc(roomRef);

  if (!roomSnap.exists()) {
    return null;
  }

  const room = roomSnap.data();
  const activeTeams = getActiveTeamsFromRoom(room);
  const fallbackScoreboard = activeTeams
    .map((team) => {
      const teamId = toTeamId(team.id);
      const progress = getTeamProgress(room, teamId, 0);

      const players = (team.players || []).map((player) => ({
        id: String(player?.playerId || player?.id || ""),
        playerId: String(player?.playerId || player?.id || ""),
        name: String(player?.name || "").trim(),
        avatarUrl: String(player?.avatarUrl || "").trim() || "/assets/brand/vsr.png",
        isCaptain: String(player?.playerId || player?.id || "") === String(team.captainPlayerId || "")
      }));

      return {
        teamId,
        teamName: team.name || `Team ${teamId}`,
        score: getTeamScore(room, teamId, progress),
        phase: progress.phase || getRoomGamePhase(room),
        status: progress.status || "waiting",
        textCompletedCount: Number(
          progress.textCompletedCount ?? progress.textAnsweredCount ?? 0
        ),
        totalTextQuestions: Number(progress.totalTextQuestions || 0),
        players
      };
    })
    .sort((a, b) => Number(b.score || 0) - Number(a.score || 0));

  const roomResults = Array.isArray(room.results) ? room.results : [];
  const scoreboard = roomResults.length > 0
    ? roomResults
        .map((result) => ({
          teamId: toTeamId(result.teamId),
          teamName: String(result.teamName || `Team ${result.teamId}`),
          score: Number(result.score || 0),
          phase: String(result.phase || GAME_PHASES.FINISHED),
          status: String(result.status || "finished"),
          textCompletedCount: Number(result.textCompleted ?? result.textCompletedCount ?? 0),
          totalTextQuestions: Number(result.totalTextQuestions || 0),
          players: Array.isArray(result.players)
            ? result.players.map((player) => ({
                id: String(player?.playerId || player?.id || ""),
                playerId: String(player?.playerId || player?.id || ""),
                name: String(player?.name || "").trim(),
                avatarUrl: String(player?.avatarUrl || "").trim() || "/assets/brand/vsr.png",
                isCaptain: Boolean(player?.isCaptain)
              }))
            : []
        }))
        .sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
    : fallbackScoreboard;

  return {
    roomCode: cleanCode,
    status: room.status || ROOM_STATUSES.LOBBY,
    gameStatus: room.gameStatus || (room.status === ROOM_STATUSES.STARTED ? "running" : String(room.status || "").toLowerCase()),
    gamePhase: getRoomGamePhase(room),
    scoreboard,
    winner: room.winner || null,
    finishedAt: room.finishedAt || null,
    stoppedAt: room.stoppedAt || null
  };
}

// Backward-compatible wrappers for older component imports
export async function syncTextRoundProgress({
  roomCode,
  teamId,
  earnedPoints,
  textAnsweredCount,
  currentQuestionIndex,
  status,
  textCompleted,
  extraProgress
}) {
  const safeAnsweredCount = Number.isFinite(Number(textAnsweredCount))
    ? Number(textAnsweredCount)
    : 0;
  const safeCurrentQuestionIndex = Number.isFinite(Number(currentQuestionIndex))
    ? Number(currentQuestionIndex)
    : 0;
  const safeTotal = Number.isFinite(Number(extraProgress?.textTotalCount))
    ? Number(extraProgress.textTotalCount)
    : Number(extraProgress?.textTotal || 0);

  if (status === "answering" || status === "playing") {
    return advanceTeamTextQuestion({
      roomCode,
      teamId,
      nextQuestionIndex: safeCurrentQuestionIndex
    });
  }

  if (textCompleted) {
    await updateTeamTextAnswer({
      roomCode,
      teamId,
      answer: extraProgress?.answer || "",
      isCorrect: Number(earnedPoints || 0) > 0,
      earnedPoints,
      questionIndex: safeCurrentQuestionIndex,
      answeredCount: safeAnsweredCount,
      textTotalCount: safeTotal
    });

    return markTeamTextDone({ roomCode, teamId });
  }

  return updateTeamTextAnswer({
    roomCode,
    teamId,
    answer: extraProgress?.answer || "",
    isCorrect: Number(earnedPoints || 0) > 0,
    earnedPoints,
    questionIndex: safeCurrentQuestionIndex,
    answeredCount: safeAnsweredCount,
    textTotalCount: safeTotal
  });
}

export async function markTeamReadyForPhotoRound({ roomCode, teamId }) {
  return markTeamTextDone({ roomCode, teamId });
}

export async function judgePhotoQuestion(payload) {
  return judgePhotoRound(payload);
}

// Optional room status wrappers in game service.
export async function pauseRoomGameState(roomCode) {
  const roomRef = doc(db, "rooms", String(roomCode || "").toUpperCase());
  await updateDoc(roomRef, {
    status: ROOM_STATUSES.PAUSED,
    gameStatus: "paused",
    pausedAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
}

export async function resumeRoomGameState(roomCode) {
  const roomRef = doc(db, "rooms", String(roomCode || "").toUpperCase());
  await updateDoc(roomRef, {
    status: ROOM_STATUSES.STARTED,
    gameStatus: "running",
    resumedAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
}

export async function stopRoomGameState(roomCode) {
  const roomRef = doc(db, "rooms", String(roomCode || "").toUpperCase());
  await updateDoc(roomRef, {
    status: ROOM_STATUSES.STOPPED,
    gameStatus: "stopped",
    stoppedAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
}
