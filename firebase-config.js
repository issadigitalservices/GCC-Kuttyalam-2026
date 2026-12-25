import { initializeApp }
from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";

import { getAuth }
from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";

import {
    initializeFirestore,
    persistentLocalCache,
    persistentMultipleTabManager
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const firebaseConfig = {
    apiKey: "AIzaSyDOy-FkLZT5QyxEAujdrV9dTUXSS728B6g",
    authDomain: "gcc-kuttyalam-2026.firebaseapp.com",
    projectId: "gcc-kuttyalam-2026",
    storageBucket: "gcc-kuttyalam-2026.firebasestorage.app",
    messagingSenderId: "271349001539",
    appId: "1:271349001539:web:222e2bd0ab62fc2d95d3f6"
};

const app = initializeApp(firebaseConfig);

const auth = getAuth(app);
const db = initializeFirestore(app, {
    localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager()
    })
});

export { app, auth, db };