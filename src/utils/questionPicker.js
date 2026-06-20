import { SCORE_CONFIG } from "../config/gameConfig.js";

const TEXT_DIFFICULTIES = ["easy", "medium", "hard"];

const PHOTO_ROUND_CONFIG = [
  {
    key: "photo_location",
    title: "გამოიცანი ლოკაცია ფოტოს მიხედვით",
    type: "image_guess_location",
    requiredCount: 3,
    shortageMessage: "ფოტო-ლოკაციის კითხვები არ არის საკმარისი"
  },
  {
    key: "photo_event",
    title: "გამოიცანი მოვლენა ფოტოთი",
    type: "image_guess_event",
    requiredCount: 3,
    shortageMessage: "ფოტო-მოვლენის კითხვები არ არის საკმარისი"
  },
  {
    key: "photo_person",
    title: "გამოიცანი პიროვნება ფოტოთი",
    type: "image_guess_person",
    requiredCount: 3,
    shortageMessage: "ფოტო-პიროვნების კითხვები არ არის საკმარისი"
  }
];

function toNumber(value, fallback = 0) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.max(0, Math.floor(parsed));
}

function shuffleArray(array) {
  const copy = [...array];

  for (let index = copy.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    const temp = copy[index];
    copy[index] = copy[randomIndex];
    copy[randomIndex] = temp;
  }

  return copy;
}

function normalizeQuestionForGame(question) {
  const acceptedAnswers = Array.isArray(question.acceptedAnswers)
    ? question.acceptedAnswers
        .filter((answer) => typeof answer === "string")
        .map((answer) => answer.trim())
        .filter(Boolean)
    : [];

  const correctAnswer =
    typeof question.correctAnswer === "string"
      ? question.correctAnswer.trim()
      : typeof question.answer === "string"
        ? question.answer.trim()
        : "";

  const images = Array.isArray(question.images)
    ? question.images
        .filter((url) => typeof url === "string")
        .map((url) => url.trim())
        .filter(Boolean)
    : [];

  const uniqueAnswers = [...new Set(acceptedAnswers)];

  if (question.checkMode === "auto" && correctAnswer && !uniqueAnswers.includes(correctAnswer)) {
    uniqueAnswers.push(correctAnswer);
  }

  return {
    ...question,
    correctAnswer,
    answer: correctAnswer,
    images,
    acceptedAnswers: uniqueAnswers,
    checkMode: question.checkMode === "manual" ? "manual" : "auto"
  };
}

function getDifficultyLabelForError(difficulty) {
  const labels = {
    easy: "მარტივი",
    medium: "საშუალო",
    hard: "რთული"
  };

  return labels[difficulty] || difficulty;
}

function groupTextQuestionsByDifficulty(questions) {
  const grouped = {
    easy: [],
    medium: [],
    hard: []
  };

  (questions || []).forEach((question) => {
    if (!question || typeof question !== "object") {
      return;
    }

    if (question.type !== "text") {
      return;
    }

    if (!TEXT_DIFFICULTIES.includes(question.difficulty)) {
      return;
    }

    grouped[question.difficulty].push(normalizeQuestionForGame(question));
  });

  return grouped;
}

function ensureEnoughTextQuestions(groupedByDifficulty, requiredTotals) {
  TEXT_DIFFICULTIES.forEach((difficulty) => {
    const availableCount = groupedByDifficulty[difficulty].length;
    const requiredCount = requiredTotals[difficulty];

    if (availableCount < requiredCount) {
      throw new Error(
        `${getDifficultyLabelForError(difficulty)} კითხვები არ არის საკმარისი. საჭიროა ${requiredCount}, გაქვს ${availableCount}.`
      );
    }
  });
}

function pickPhotoRoundQuestions(questions, config) {
  const available = (questions || [])
    .filter((question) => question?.type === config.type)
    .map((question) => normalizeQuestionForGame(question))
    .filter((question) => Array.isArray(question.images) && question.images.length === 4)
    .filter((question) => question.checkMode === "manual");

  if (available.length < config.requiredCount) {
    throw new Error(
      `${config.shortageMessage}. საჭიროა ${config.requiredCount}, გაქვს ${available.length}.`
    );
  }

  return shuffleArray(available).slice(0, config.requiredCount);
}

export function createTeamQuestionSets({
  questions,
  teams,
  easyCount,
  mediumCount,
  hardCount
}) {
  const safeTeams = Array.isArray(teams) ? teams : [];

  if (safeTeams.length === 0) {
    throw new Error("გუნდები ვერ მოიძებნა თამაშის დასაწყებად.");
  }

  const safeEasyCount = toNumber(easyCount, 3);
  const safeMediumCount = toNumber(mediumCount, 3);
  const safeHardCount = toNumber(hardCount, 3);

  const groupedByDifficulty = groupTextQuestionsByDifficulty(questions || []);

  const requiredTotals = {
    easy: safeTeams.length * safeEasyCount,
    medium: safeTeams.length * safeMediumCount,
    hard: safeTeams.length * safeHardCount
  };

  ensureEnoughTextQuestions(groupedByDifficulty, requiredTotals);

  const pickedByDifficulty = {
    easy: shuffleArray(groupedByDifficulty.easy).slice(0, requiredTotals.easy),
    medium: shuffleArray(groupedByDifficulty.medium).slice(0, requiredTotals.medium),
    hard: shuffleArray(groupedByDifficulty.hard).slice(0, requiredTotals.hard)
  };

  const teamQuestionSets = {};

  safeTeams.forEach((team, index) => {
    const easyStart = index * safeEasyCount;
    const mediumStart = index * safeMediumCount;
    const hardStart = index * safeHardCount;
    const easy = pickedByDifficulty.easy.slice(easyStart, easyStart + safeEasyCount);
    const medium = pickedByDifficulty.medium.slice(
      mediumStart,
      mediumStart + safeMediumCount
    );
    const hard = pickedByDifficulty.hard.slice(hardStart, hardStart + safeHardCount);

    teamQuestionSets[String(team.id)] = {
      easy,
      medium,
      hard,
      textQuestions: [...easy, ...medium, ...hard]
    };
  });

  return teamQuestionSets;
}

export function createPhotoRounds(questions) {
  return PHOTO_ROUND_CONFIG.map((config, index) => {
    return {
      key: config.key,
      title: config.title,
      roundIndex: index,
      questions: pickPhotoRoundQuestions(questions, config)
    };
  });
}

export function createGameQuestionSets({
  questions,
  teams,
  easyCount,
  mediumCount,
  hardCount
}) {
  const teamQuestionSets = createTeamQuestionSets({
    questions,
    teams,
    easyCount,
    mediumCount,
    hardCount
  });

  const photoRounds = createPhotoRounds(questions);

  const textTotalCount =
    toNumber(easyCount, 3) + toNumber(mediumCount, 3) + toNumber(hardCount, 3);

  return {
    teamQuestionSets,
    photoRounds,
    textTotalCount
  };
}

export function flattenTeamQuestionSet(teamQuestionSet) {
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

export function getDifficultyLabel(difficulty) {
  const labels = {
    easy: "მარტივი",
    medium: "საშუალო",
    hard: "რთული"
  };

  return labels[difficulty] || difficulty;
}

export function getMaxPointsByDifficulty(difficulty) {
  const points = {
    easy: Number(SCORE_CONFIG.REGULAR_MAX || 100),
    medium: Number(SCORE_CONFIG.REGULAR_MAX || 100),
    hard: Number(SCORE_CONFIG.REGULAR_MAX || 100)
  };

  return points[difficulty] || Number(SCORE_CONFIG.REGULAR_MAX || 100);
}

export { PHOTO_ROUND_CONFIG };
