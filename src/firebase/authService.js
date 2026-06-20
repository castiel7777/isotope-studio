import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut
} from "firebase/auth";

import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc
} from "firebase/firestore";

import { auth, db } from "./firebaseConfig.js";

const googleProvider = new GoogleAuthProvider();

async function saveUserToFirestore(user) {
  try {
    const userRef = doc(db, "users", user.uid);
    const userSnap = await getDoc(userRef);

    if (!userSnap.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        name: user.displayName || "Host",
        email: user.email,
        photoURL: user.photoURL || "",
        role: "host",
        createdAt: serverTimestamp(),
        lastLoginAt: serverTimestamp()
      });

      return;
    }

    await setDoc(
      userRef,
      {
        name: user.displayName || "Host",
        email: user.email,
        photoURL: user.photoURL || "",
        lastLoginAt: serverTimestamp()
      },
      { merge: true }
    );
  } catch (error) {
    console.warn("User Firestore save failed:", error);
  }
}

export async function loginWithGoogle() {
  const result = await signInWithPopup(auth, googleProvider);
  await saveUserToFirestore(result.user);
  return result.user;
}

export async function logoutUser() {
  await signOut(auth);
}

export function listenToAuth(callback) {
  return onAuthStateChanged(auth, callback);
}