// Central game configuration for the project.
// This file is meant to be the single source of truth for room/game enums
// and baseline scoring rules used in future refactors.

export const ROOM_STATUSES = Object.freeze({
  LOBBY: "lobby",
  STARTED: "started",
  PAUSED: "paused",
  STOPPED: "stopped",
  FINISHED: "finished"
});

export const GAME_PHASES = Object.freeze({
  TEXT: "text",
  PHOTO: "photo",
  TRUE_FALSE: "true_false",
  MULTIPLE_CHOICE: "multiple_choice",
  BLITZ: "blitz",
  RISK: "risk",
  HINTS: "hints",
  FINISHED: "finished"
});

export const QUESTION_TYPES = Object.freeze({
  TEXT: "text",
  IMAGE_GUESS_LOCATION: "image_guess_location",
  IMAGE_GUESS_EVENT: "image_guess_event",
  IMAGE_GUESS_PERSON: "image_guess_person",
  TRUE_FALSE: "true_false",
  MULTIPLE_CHOICE: "multiple_choice",
  BLITZ: "blitz",
  RISK: "risk",
  HINTS: "hints"
});

// Backward-compatibility alias for old datasets.
// If older entries still use "audio", we normalize them to true_false.
export const LEGACY_QUESTION_TYPE_ALIASES = Object.freeze({
  audio: QUESTION_TYPES.TRUE_FALSE
});

// Deprecated legacy score models (e.g. 1000-point photo) should not be used
// for new logic. New baseline scores are capped as below:
// - regular questions (text/classic): 0..100
// - extra/manual rounds (photo/host-judged): 0..200
export const SCORE_CONFIG = Object.freeze({
  REGULAR_MAX: 100,
  EXTRA_MAX: 200,
  BLITZ_CORRECT: 100
});

export const PHOTO_QUESTION_TYPES = Object.freeze([
  QUESTION_TYPES.IMAGE_GUESS_LOCATION,
  QUESTION_TYPES.IMAGE_GUESS_EVENT,
  QUESTION_TYPES.IMAGE_GUESS_PERSON
]);

// Round system definitions for current and future game modes.
// "audio" round is intentionally unsupported. true_false replaces that concept.
export const ROUND_DEFINITIONS = Object.freeze({
  text: Object.freeze({
    id: GAME_PHASES.TEXT,
    label: "ტექსტური ეტაპი",
    enabledByDefault: true,
    answerMode: "captain_only",
    scoring: Object.freeze({
      kind: "time_based",
      min: 0,
      max: SCORE_CONFIG.REGULAR_MAX
    })
  }),
  photo: Object.freeze({
    id: GAME_PHASES.PHOTO,
    label: "ფოტო ეტაპი",
    enabledByDefault: true,
    answerMode: "captain_only",
    scoring: Object.freeze({
      kind: "manual",
      min: 0,
      max: SCORE_CONFIG.EXTRA_MAX
    })
  }),
  true_false: Object.freeze({
    id: GAME_PHASES.TRUE_FALSE,
    label: "მართალია / მცდარია",
    enabledByDefault: false,
    comingSoon: true,
    answerMode: "all_players",
    waitForAllPlayers: true,
    scoring: Object.freeze({
      kind: "shared_team_ratio",
      min: 0,
      max: SCORE_CONFIG.REGULAR_MAX
    })
  }),
  multiple_choice: Object.freeze({
    id: GAME_PHASES.MULTIPLE_CHOICE,
    label: "აირჩიე სწორი პასუხი",
    enabledByDefault: false,
    comingSoon: true,
    answerMode: "all_players",
    waitForAllPlayers: true,
    scoring: Object.freeze({
      kind: "shared_team_ratio",
      min: 0,
      max: SCORE_CONFIG.REGULAR_MAX
    })
  }),
  blitz: Object.freeze({
    id: GAME_PHASES.BLITZ,
    label: "ბლიცი",
    enabledByDefault: false,
    comingSoon: true,
    answerMode: "captain_only",
    config: Object.freeze({
      durationSeconds: 60
    }),
    scoring: Object.freeze({
      kind: "fixed_per_correct",
      perCorrect: SCORE_CONFIG.BLITZ_CORRECT
    })
  }),
  risk: Object.freeze({
    id: GAME_PHASES.RISK,
    label: "რისკი",
    enabledByDefault: false,
    comingSoon: true,
    answerMode: "captain_only",
    scoring: Object.freeze({
      kind: "risk_bid"
    })
  }),
  hints: Object.freeze({
    id: GAME_PHASES.HINTS,
    label: "მინიშნებები",
    enabledByDefault: false,
    comingSoon: true,
    answerMode: "captain_only",
    scoring: Object.freeze({
      kind: "hint_step"
    })
  })
});

export const DEFAULT_ENABLED_ROUNDS = Object.freeze({
  [GAME_PHASES.TEXT]: true,
  [GAME_PHASES.PHOTO]: true,
  [GAME_PHASES.TRUE_FALSE]: false,
  [GAME_PHASES.MULTIPLE_CHOICE]: false,
  [GAME_PHASES.BLITZ]: false,
  [GAME_PHASES.RISK]: false,
  [GAME_PHASES.HINTS]: false
});

export const RISK_SCORE_OPTIONS = Object.freeze([100, 300, 500, 1000]);

export const HINTS_SCORE_STEPS = Object.freeze([
  Object.freeze({ hintIndex: 1, points: 1000 }),
  Object.freeze({ hintIndex: 2, points: 700 }),
  Object.freeze({ hintIndex: 3, points: 400 })
]);

export function normalizeQuestionType(type) {
  const cleanType = String(type || "").trim();

  if (LEGACY_QUESTION_TYPE_ALIASES[cleanType]) {
    return LEGACY_QUESTION_TYPE_ALIASES[cleanType];
  }

  return cleanType;
}

export function getRoundDefinition(phase) {
  const key = String(phase || "").trim();

  if (!key) {
    return null;
  }

  return ROUND_DEFINITIONS[key] || null;
}

export function getEnabledRoundIds(enabledRounds = {}) {
  return Object.keys(DEFAULT_ENABLED_ROUNDS).filter((roundId) => {
    const roomValue = enabledRounds?.[roundId];
    if (typeof roomValue === "boolean") {
      return roomValue;
    }

    return Boolean(DEFAULT_ENABLED_ROUNDS[roundId]);
  });
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// Regular auto-scored question helper.
// Host-driven/manual rounds are intentionally excluded from this formula.
export function calculateTextScore({ isCorrect, timeLeft, totalTime }) {
  if (!isCorrect) {
    return 0;
  }

  const safeTotal = Number(totalTime);
  const safeLeft = Number(timeLeft);

  if (!Number.isFinite(safeTotal) || safeTotal <= 0) {
    return SCORE_CONFIG.REGULAR_MAX;
  }

  const ratio = clamp(safeLeft / safeTotal, 0, 1);

  return Math.round(ratio * SCORE_CONFIG.REGULAR_MAX);
}

// Host/manual judging helper for extra rounds.
// Supports boolean, number ratio, or semantic string result.
export function calculateManualRoundScore({ result }) {
  if (result === true || result === "correct" || result === "full") {
    return SCORE_CONFIG.EXTRA_MAX;
  }

  if (result === false || result === "wrong" || result === "none") {
    return 0;
  }

  if (typeof result === "number" && Number.isFinite(result)) {
    return Math.round(clamp(result, 0, 1) * SCORE_CONFIG.EXTRA_MAX);
  }

  if (result === "partial") {
    return Math.round(SCORE_CONFIG.EXTRA_MAX / 2);
  }

  return 0;
}

// Prepared helper for upcoming true_false / multiple_choice team-wide modes.
// In those modes all team members can participate and points may be shared.
export function calculateSharedTeamScore({
  totalParticipants,
  correctParticipants,
  maxPoints = SCORE_CONFIG.REGULAR_MAX
}) {
  const safeTotal = Number(totalParticipants);
  const safeCorrect = Number(correctParticipants);

  if (!Number.isFinite(safeTotal) || safeTotal <= 0) {
    return 0;
  }

  const ratio = clamp(
    Number.isFinite(safeCorrect) ? safeCorrect / safeTotal : 0,
    0,
    1
  );

  return Math.round(ratio * Number(maxPoints || SCORE_CONFIG.REGULAR_MAX));
}
