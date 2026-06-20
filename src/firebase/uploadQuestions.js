import { doc, writeBatch, serverTimestamp } from "firebase/firestore";
import { db } from "./firebaseConfig.js";
import { questionsSeed } from "../data/questionsSeed.js";

export async function uploadQuestionsSeed() {
  const batch = writeBatch(db);

  questionsSeed.forEach((question) => {
    const questionRef = doc(db, "questions", question.id);

    batch.set(questionRef, {
      ...question,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  await batch.commit();

  return questionsSeed.length;
}