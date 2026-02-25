// ─────────────────────────────────────────────────────────────────────────────
// PUB NEWS CHALLENGE — Firebase Config
// ─────────────────────────────────────────────────────────────────────────────
// Firestore security rules (paste these in Firebase Console → Firestore → Rules):
//
//   rules_version = '2';
//   service cloud.firestore {
//     match /databases/{database}/documents {
//       match /leaderboard/{initials} {
//         allow read: if true;
//         allow write: if request.resource.data.initials == initials
//                      && initials.matches('[A-Z]{1,3}');
//       }
//     }
//   }
//
// ─────────────────────────────────────────────────────────────────────────────

var FIREBASE_CONFIG = {
  apiKey:            "AIzaSyCMCkvpFSZFjGXVRCCuK9RiA_xZ66hlSBE",
  authDomain:        "test01-fb835.firebaseapp.com",
  projectId:         "test01-fb835",
  storageBucket:     "test01-fb835.firebasestorage.app",
  messagingSenderId: "235555745168",
  appId:             "1:235555745168:web:20ba6c83549b4c4eb4d715"
};
