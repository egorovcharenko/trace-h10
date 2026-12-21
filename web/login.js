import { initializeApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
} from "firebase/auth";
const auth = getAuth(initializeApp(FIREBASE_CONFIG));
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" });
window.traceAuth = {
  login: () => signInWithPopup(auth, provider),
  logout: () => signOut(auth),
  observe: (fn) => onAuthStateChanged(auth, fn),
  token: () => auth.currentUser.getIdToken(),
};
