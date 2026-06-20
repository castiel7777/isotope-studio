import { collection, getDocs, query, where } from "firebase/firestore";

import {
  normalizeQuestionType,
  PHOTO_QUESTION_TYPES,
  QUESTION_TYPES
} from "../config/gameConfig.js";
import { db } from "./firebaseConfig.js";

const ALLOWED_DIFFICULTIES = new Set(["easy", "medium", "hard", "photo"]);
const LEGACY_ALLOWED_TYPES = new Set(["image_choose_location"]);
const ALLOWED_TYPES = new Set([
  ...Object.values(QUESTION_TYPES),
  ...LEGACY_ALLOWED_TYPES
]);
const ALLOWED_CHECK_MODES = new Set(["auto", "manual"]);
const PHOTO_TYPES_WITH_IMAGES = new Set([
  ...PHOTO_QUESTION_TYPES,
  "image_choose_location"
]);

function toCleanString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeAcceptedAnswers(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  const unique = new Set();

  value.forEach((item) => {
    const cleaned = toCleanString(item);

    if (cleaned) {
      unique.add(cleaned);
    }
  });

  return [...unique];
}

function normalizeQuestion(snapshotDoc) {
  const data = snapshotDoc.data();

  const difficulty = toCleanString(data.difficulty);
  const type = normalizeQuestionType(toCleanString(data.type));
  const checkMode = toCleanString(data.checkMode);
  const category = toCleanString(data.category) || "ზოგადი";
  const question = toCleanString(data.question);
  const correctAnswer = toCleanString(data.correctAnswer);
  const pointsMode = toCleanString(data.pointsMode) || "speed";
  const images = Array.isArray(data.images)
    ? data.images.filter((url) => typeof url === "string" && toCleanString(url))
    : [];

  if (!ALLOWED_DIFFICULTIES.has(difficulty)) {
    return null;
  }

  if (!ALLOWED_TYPES.has(type)) {
    return null;
  }

  if (!ALLOWED_CHECK_MODES.has(checkMode)) {
    return null;
  }

  if (!question || !correctAnswer) {
    return null;
  }

  if (PHOTO_TYPES_WITH_IMAGES.has(type)) {
    if (images.length !== 4) {
      return null;
    }

    if (checkMode !== "manual") {
      return null;
    }
  }

  const acceptedAnswers = normalizeAcceptedAnswers(data.acceptedAnswers);

  if (checkMode === "auto") {
    const hasCorrectAnswer = acceptedAnswers.includes(correctAnswer);

    if (!hasCorrectAnswer) {
      acceptedAnswers.push(correctAnswer);
    }

    if (acceptedAnswers.length === 0) {
      return null;
    }
  }

  return {
    id: snapshotDoc.id,
    type,
    checkMode,
    difficulty,
    category,
    question,
    correctAnswer,
    answer: correctAnswer,
    acceptedAnswers,
    images,
    pointsMode,
    isActive: true
  };
}

export async function getActiveQuestions() {
  const questionsRef = collection(db, "questions");
  const activeQuestionsQuery = query(questionsRef, where("isActive", "==", true));
  const snapshot = await getDocs(activeQuestionsQuery);

  return snapshot.docs
    .map((snapshotDoc) => normalizeQuestion(snapshotDoc))
    .filter(Boolean);
}

export function filterQuestionsByRoomSettings(questions, roomData) {
  const selectedCategory = toCleanString(roomData?.category);

  if (!selectedCategory || selectedCategory === "all") {
    return questions;
  }

  return questions.filter((question) => question.category === selectedCategory);
}
