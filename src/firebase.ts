import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore, doc, getDocFromServer, getDoc, DocumentReference, DocumentSnapshot } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export async function getDocWithTimeout(docRef: DocumentReference, timeoutMs = 5000): Promise<DocumentSnapshot> {
  let timeoutId: NodeJS.Timeout;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error("หมดเวลาเชื่อมต่อระบบฐานข้อมูล (Timeout) กรุณาตรวจสอบอินเทอร์เน็ตของท่าน หรือสลับไปใช้รหัสเชื่อมต่ออื่น"));
    }, timeoutMs);
  });
  
  try {
    const result = await Promise.race([getDoc(docRef), timeoutPromise]);
    clearTimeout(timeoutId!);
    return result as DocumentSnapshot;
  } catch (error) {
    clearTimeout(timeoutId!);
    throw error;
  }
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error("Please check your Firebase configuration.");
    }
  }
}
testConnection();

