// firebase.js
import AsyncStorage from "@react-native-async-storage/async-storage";
import { initializeApp } from "firebase/app";
import {
  getAuth,
  getReactNativePersistence,
  GoogleAuthProvider,
  initializeAuth,
  sendEmailVerification,
  sendPasswordResetEmail
} from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { getStorage } from "firebase/storage";
import { Platform } from "react-native";

 const firebaseConfig = {
  apiKey: "AIzaSyBYxyHOuhQuMlUnp6Y5NAF_mTMNPhZK708",
  authDomain: "trendy-e4024.firebaseapp.com",
  projectId: "trendy-e4024",
  storageBucket: "trendy-e4024.firebasestorage.app",
  messagingSenderId: "755284728486",
  appId: "1:755284728486:web:9abcb34061566cfe553267",
  measurementId: "G-KQ4S0WMSK7"
}

const app = initializeApp(firebaseConfig);

let auth;
if (Platform.OS === "web") {
  auth = getAuth(app);
} else {
  auth = initializeAuth(app, {
    persistence: getReactNativePersistence(AsyncStorage)
  });
}

export const db = getFirestore(app);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();

// Helper functions
export const resetPassword = (email) => sendPasswordResetEmail(auth, email);
export const verifyEmail = () => sendEmailVerification(auth.currentUser);

export { auth };
