import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { initializeApp } from "firebase/app";
import {
  collection,
  doc,
  getDocs,
  getFirestore,
  serverTimestamp,
  writeBatch
} from "firebase/firestore";

import {
  normalizeQuestionType,
  PHOTO_QUESTION_TYPES,
  QUESTION_TYPES
} from "../config/gameConfig.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "../..");
const QUESTIONS_COLLECTION = "questions";

const ALLOWED_DIFFICULTIES = new Set(["easy", "medium", "hard", "photo"]);
const LEGACY_ALLOWED_TYPES = new Set(["image_choose_location"]);
const ALLOWED_TYPES = new Set([
  ...Object.values(QUESTION_TYPES),
  ...LEGACY_ALLOWED_TYPES
]);
const ALLOWED_CHECK_MODES = new Set(["auto", "manual"]);
const PHOTO_TYPES = new Set([
  ...PHOTO_QUESTION_TYPES,
  "image_choose_location"
]);

function loadEnv() {
  const envPath = path.join(ROOT_DIR, ".env");

  if (!fs.existsSync(envPath)) {
    throw new Error(".env ფაილი ვერ მოიძებნა პროექტის root-ში");
  }

  const envText = fs.readFileSync(envPath, "utf8");

  envText.split("\n").forEach((line) => {
    const cleanLine = line.trim();

    if (!cleanLine || cleanLine.startsWith("#")) {
      return;
    }

    const equalIndex = cleanLine.indexOf("=");

    if (equalIndex === -1) {
      return;
    }

    const key = cleanLine.slice(0, equalIndex).trim();
    let value = cleanLine.slice(equalIndex + 1).trim();

    value = value.replace(/^["']|["']$/g, "");
    process.env[key] = value;
  });
}

function stripBom(text) {
  if (typeof text !== "string") {
    return text;
  }

  return text.replace(/^\uFEFF/, "");
}

function chunkArray(array, size) {
  const chunks = [];

  for (let index = 0; index < array.length; index += size) {
    chunks.push(array.slice(index, index + size));
  }

  return chunks;
}

function normalizeAcceptedAnswers(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  const unique = new Set();

  value.forEach((item) => {
    if (typeof item !== "string") {
      return;
    }

    const cleaned = item.trim();

    if (!cleaned) {
      return;
    }

    unique.add(cleaned);
  });

  return [...unique];
}

function normalizeImageUrls(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((item) => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

function isValidHttpUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function validateQuestion(rawQuestion, index) {
  const questionIndex = index + 1;

  if (!rawQuestion || typeof rawQuestion !== "object" || Array.isArray(rawQuestion)) {
    throw new Error(`ჩანაწერი #${questionIndex} უნდა იყოს ობიექტი.`);
  }

  const id = String(rawQuestion.id || "").trim();
  const type = normalizeQuestionType(String(rawQuestion.type || "").trim());
  const checkMode = String(rawQuestion.checkMode || "").trim();
  const difficulty = String(rawQuestion.difficulty || "").trim();
  const category = String(rawQuestion.category || "").trim();
  const question = String(rawQuestion.question || "").trim();
  const correctAnswer = String(rawQuestion.correctAnswer || "").trim();
  const pointsMode = String(rawQuestion.pointsMode || "").trim();
  const acceptedAnswers = normalizeAcceptedAnswers(rawQuestion.acceptedAnswers);
  const images = normalizeImageUrls(rawQuestion.images);

  if (!id) {
    throw new Error(`ჩანაწერი #${questionIndex}: 'id' აუცილებელია.`);
  }

  if (!type || !ALLOWED_TYPES.has(type)) {
    throw new Error(
      `კითხვა ${id}: 'type' არასწორია. ნებადართულია: ${[...ALLOWED_TYPES].join(", ")}.`
    );
  }

  if (!checkMode || !ALLOWED_CHECK_MODES.has(checkMode)) {
    throw new Error(`კითხვა ${id}: 'checkMode' უნდა იყოს auto ან manual.`);
  }

  if (!difficulty || !ALLOWED_DIFFICULTIES.has(difficulty)) {
    throw new Error(`კითხვა ${id}: 'difficulty' უნდა იყოს easy, medium, hard ან photo.`);
  }

  if (!category) {
    throw new Error(`კითხვა ${id}: 'category' აუცილებელია.`);
  }

  if (!question) {
    throw new Error(`კითხვა ${id}: 'question' აუცილებელია.`);
  }

  if (!correctAnswer) {
    throw new Error(`კითხვა ${id}: 'correctAnswer' აუცილებელია.`);
  }

  if (!pointsMode) {
    throw new Error(`კითხვა ${id}: 'pointsMode' აუცილებელია.`);
  }

  if (typeof rawQuestion.isActive !== "boolean") {
    throw new Error(`კითხვა ${id}: 'isActive' უნდა იყოს boolean მნიშვნელობა.`);
  }

  if (acceptedAnswers.length === 0) {
    throw new Error(`კითხვა ${id}: 'acceptedAnswers' უნდა იყოს არაცარიელი მასივი.`);
  }

  if (PHOTO_TYPES.has(type)) {
    if (checkMode !== "manual") {
      throw new Error(`კითხვა ${id}: ფოტო ტიპი უნდა იყოს მხოლოდ manual checkMode.`);
    }

    if (difficulty !== "photo") {
      throw new Error(`კითხვა ${id}: ფოტო ტიპისთვის difficulty უნდა იყოს 'photo'.`);
    }

    if (images.length !== 4) {
      throw new Error(`კითხვა ${id}: ფოტო კითხვას ზუსტად 4 სურათი სჭირდება.`);
    }

    const hasInvalidUrl = images.some((url) => !isValidHttpUrl(url));

    if (hasInvalidUrl) {
      throw new Error(`კითხვა ${id}: ყველა images URL უნდა იყოს ვალიდური http/https.`);
    }
  }

  if (type === QUESTION_TYPES.TEXT && !["easy", "medium", "hard"].includes(difficulty)) {
    throw new Error(`კითხვა ${id}: ტექსტურ კითხვას difficulty უნდა ჰქონდეს easy/medium/hard.`);
  }

  const finalAcceptedAnswers = [...acceptedAnswers];

  if (checkMode === "auto" && !finalAcceptedAnswers.includes(correctAnswer)) {
    finalAcceptedAnswers.push(correctAnswer);
  }

  return {
    id,
    type,
    checkMode,
    difficulty,
    category,
    question,
    correctAnswer,
    acceptedAnswers: finalAcceptedAnswers,
    images,
    pointsMode,
    isActive: rawQuestion.isActive
  };
}

function loadQuestionsFromJson() {
  const questionsPath = path.join(ROOT_DIR, "src/data/import/questions.json");

  if (!fs.existsSync(questionsPath)) {
    throw new Error("questions.json ვერ მოიძებნა: src/data/import/questions.json");
  }

  const fileText = fs.readFileSync(questionsPath, "utf8");
  const raw = JSON.parse(stripBom(fileText));

  if (!Array.isArray(raw)) {
    throw new Error("questions.json უნდა იყოს array ფორმატში.");
  }

  const validatedQuestions = raw.map((question, index) => validateQuestion(question, index));

  const duplicateIds = validatedQuestions
    .map((question) => question.id)
    .filter((id, index, allIds) => allIds.indexOf(id) !== index);

  if (duplicateIds.length > 0) {
    throw new Error(`აღმოჩენილია დუბლირებული id-ები: ${[...new Set(duplicateIds)].join(", ")}`);
  }

  return validatedQuestions;
}

async function clearQuestionsCollection(db) {
  const questionsRef = collection(db, QUESTIONS_COLLECTION);
  const snapshot = await getDocs(questionsRef);

  if (snapshot.empty) {
    return 0;
  }

  const docs = snapshot.docs;
  const chunks = chunkArray(docs, 400);

  for (const chunk of chunks) {
    const batch = writeBatch(db);

    chunk.forEach((snapshotDoc) => {
      batch.delete(doc(db, QUESTIONS_COLLECTION, snapshotDoc.id));
    });

    await batch.commit();
  }

  return docs.length;
}

async function uploadQuestions(db, questions) {
  const chunks = chunkArray(questions, 400);

  for (const chunk of chunks) {
    const batch = writeBatch(db);

    chunk.forEach((question) => {
      const questionRef = doc(db, QUESTIONS_COLLECTION, question.id);

      batch.set(questionRef, {
        ...question,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    });

    await batch.commit();
  }
}

function printSummary(questions, deletedCount) {
  const difficultyCounts = {
    easy: 0,
    medium: 0,
    hard: 0,
    photo: 0
  };

  let manualCount = 0;
  let photoCount = 0;

  questions.forEach((question) => {
    if (Number.isFinite(Number(difficultyCounts[question.difficulty]))) {
      difficultyCounts[question.difficulty] += 1;
    }

    if (question.checkMode === "manual") {
      manualCount += 1;
    }

    if (PHOTO_TYPES.has(question.type)) {
      photoCount += 1;
    }
  });

  console.log("✅ კითხვების იმპორტი დასრულდა.");
  console.log(`- წაიშალა ძველი ჩანაწერები: ${deletedCount}`);
  console.log(`- ატვირთული ჯამში: ${questions.length}`);
  console.log(`- easy: ${difficultyCounts.easy}`);
  console.log(`- medium: ${difficultyCounts.medium}`);
  console.log(`- hard: ${difficultyCounts.hard}`);
  console.log(`- photo: ${difficultyCounts.photo}`);
  console.log(`- manual: ${manualCount}`);
  console.log(`- photo/image ტიპები: ${photoCount}`);
}

async function run() {
  loadEnv();

  const firebaseConfig = {
    apiKey: process.env.VITE_FIREBASE_API_KEY,
    authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: process.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.VITE_FIREBASE_APP_ID
  };

  if (!firebaseConfig.apiKey || !firebaseConfig.projectId) {
    throw new Error("Firebase config არასწორია. შეამოწმე .env ფაილი.");
  }

  const app = initializeApp(firebaseConfig);
  const db = getFirestore(app);

  const questions = loadQuestionsFromJson();
  const deletedCount = await clearQuestionsCollection(db);
  await uploadQuestions(db, questions);

  printSummary(questions, deletedCount);
}

run().catch((error) => {
  console.error("❌ კითხვების იმპორტი ჩავარდა:", error.message || error);
  process.exitCode = 1;
});
