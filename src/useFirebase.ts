import { useState, useEffect, SetStateAction, Dispatch } from "react";
import { collection, doc, setDoc, deleteDoc, onSnapshot } from "firebase/firestore";
import { db, getDocWithTimeout } from "./firebase";
import { Employee, AttendanceRecord, GeneralSettings } from "./types";
import { DEFAULT_SETTINGS } from "./data";

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface CustomUser {
  uid: string;
  email: string;
  displayName: string;
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null, userId?: string) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: userId || null,
      email: userId || null,
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function useFirebaseData() {
  const [isReady, setIsReady] = useState(false);
  const [user, setUser] = useState<CustomUser | null>(null);
  const [authResolved, setAuthResolved] = useState(false);
  const [settings, setSettingsState] = useState<GeneralSettings>(DEFAULT_SETTINGS);
  const [employees, setEmployeesState] = useState<Employee[]>([]);
  const [attendance, setAttendanceState] = useState<AttendanceRecord[]>([]);
  const [authError, setAuthError] = useState<string | null>(null);

  // Initialize Auth on Mount: Auto-login from localStorage
  useEffect(() => {
    const initAuth = async () => {
      const storedUsername = localStorage.getItem("shiftmaster_login_username");
      const storedPassword = localStorage.getItem("shiftmaster_login_password");

      if (storedUsername && storedPassword) {
        const usernameClean = storedUsername.trim().toLowerCase();
        try {
          const settingsRef = doc(db, "users", usernameClean, "settings", "general");
          const settingsSnap = await getDocWithTimeout(settingsRef, 4000);
          if (settingsSnap.exists()) {
            const data = settingsSnap.data();
            // Check password stored in Settings document
            if (data.ownerPassword === storedPassword) {
              setUser({
                uid: usernameClean,
                email: `${usernameClean}@shiftmaster.com`,
                displayName: usernameClean
              });
              setAuthResolved(true);
              return;
            }
          }
        } catch (e) {
          console.error("Auto login recovery failed", e);
        }
      }
      
      // If we also had auto login email credentials previously, clean them up or reset
      setUser(null);
      setAuthResolved(true);
    };

    initAuth();
  }, []);

  // Setup Firestore Real-time listeners when user state changes
  useEffect(() => {
    let unsubSettings: (() => void) | null = null;
    let unsubEmps: (() => void) | null = null;
    let unsubAtt: (() => void) | null = null;

    const cleanupListeners = () => {
      if (unsubSettings) { unsubSettings(); unsubSettings = null; }
      if (unsubEmps) { unsubEmps(); unsubEmps = null; }
      if (unsubAtt) { unsubAtt(); unsubAtt = null; }
    };

    cleanupListeners();

    if (user) {
      const uid = user.uid;
      const settingsPath = `users/${uid}/settings/general`;
      const settingsRef = doc(db, "users", uid, "settings", "general");

      // 1. Settings listener
      unsubSettings = onSnapshot(settingsRef, async (docSnap) => {
         if (docSnap.exists()) {
           const data = docSnap.data() as GeneralSettings;
           if (!data.connectionCode) {
             // Generate a randomized, scrambled connection code
             const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
             let code = "";
             for (let i = 0; i < 16; i++) {
               code += chars.charAt(Math.floor(Math.random() * chars.length));
             }
             const updated = { ...data, connectionCode: code };
             // Save to user settings
             await setDoc(settingsRef, updated);
             // Also register it in the shop_codes collection
             await setDoc(doc(db, "shop_codes", code), { ownerUid: uid });
           } else {
             setSettingsState(data);
           }
         }
      }, (err) => {
         console.error("Settings listener error", err);
      });

      // 2. Employees listener
      const empsPath = `users/${uid}/employees`;
      const empsCollectionRef = collection(db, "users", uid, "employees");
      unsubEmps = onSnapshot(empsCollectionRef, (snapshot) => {
         const emps: Employee[] = [];
         snapshot.forEach(d => emps.push(d.data() as Employee));
         setEmployeesState(emps);
      }, (err) => {
         console.error("Employees listener error", err);
      });

      // 3. Attendance listener
      const attPath = `users/${uid}/attendanceRecords`;
      const attCollectionRef = collection(db, "users", uid, "attendanceRecords");
      unsubAtt = onSnapshot(attCollectionRef, (snapshot) => {
         const recs: AttendanceRecord[] = [];
         snapshot.forEach(d => recs.push(d.data() as AttendanceRecord));
         setAttendanceState(recs);
         setIsReady(true);
      }, (err) => {
         console.error("Attendance listener error", err);
      });
    } else {
      setSettingsState(DEFAULT_SETTINGS);
      setEmployeesState([]);
      setAttendanceState([]);
      setIsReady(false);
    }

    return () => {
      cleanupListeners();
    };
  }, [user]);

  // Expose Dispatch methods for synchronized writes
  const setSettings: Dispatch<SetStateAction<GeneralSettings>> = (action) => {
    setSettingsState((prev) => {
      const next = typeof action === "function" ? action(prev) : action;
      const currentUid = user?.uid;
      if (currentUid) {
        const path = `users/${currentUid}/settings/general`;
        setDoc(doc(db, "users", currentUid, "settings", "general"), next).catch((err) => {
          handleFirestoreError(err, OperationType.WRITE, path, currentUid);
        });
      }
      return next;
    });
  };

  const setEmployees: Dispatch<SetStateAction<Employee[]>> = (action) => {
    setEmployeesState((prev) => {
      const next = typeof action === "function" ? action(prev) : action;
      const currentUid = user?.uid;
      if (!currentUid) return next;
      
      const addedOrModified = next.filter(n => {
        const p = prev.find(x => x.id === n.id);
        return !p || JSON.stringify(p) !== JSON.stringify(n);
      });
      
      addedOrModified.forEach(emp => {
         const empPath = `users/${currentUid}/employees/${emp.id}`;
         const empRef = doc(db, "users", currentUid, "employees", String(emp.id));
         setDoc(empRef, emp).catch((err) => {
           handleFirestoreError(err, OperationType.WRITE, empPath, currentUid);
         });
      });

      // Sync deleted employees to Firestore
      const deleted = prev.filter(p => !next.some(n => n.id === p.id));
      deleted.forEach(emp => {
         const empPath = `users/${currentUid}/employees/${emp.id}`;
         const empRef = doc(db, "users", currentUid, "employees", String(emp.id));
         deleteDoc(empRef).catch((err) => {
           handleFirestoreError(err, OperationType.DELETE, empPath, currentUid);
         });
      });

      return next;
    });
  };

  const setAttendance: Dispatch<SetStateAction<AttendanceRecord[]>> = (action) => {
    setAttendanceState((prev) => {
      const next = typeof action === "function" ? action(prev) : action;
      const currentUid = user?.uid;
      if (!currentUid) return next;
      
      const addedOrModified = next.filter(n => {
        const p = prev.find(x => x.id === n.id);
        return !p || JSON.stringify(p) !== JSON.stringify(n);
      });

      addedOrModified.forEach(rec => {
         const recPath = `users/${currentUid}/attendanceRecords/${rec.id}`;
         const recRef = doc(db, "users", currentUid, "attendanceRecords", String(rec.id));
         setDoc(recRef, rec).catch((err) => {
           handleFirestoreError(err, OperationType.WRITE, recPath, currentUid);
         });
      });

      return next;
    });
  };

  // Custom Sign Up - Creates credentials directly inside settings doc in Firestore
  const signUpWithEmail = async (usernameInput: string, pass: string, autoLogin = true) => {
    setAuthError(null);
    const username = usernameInput.trim().toLowerCase();

    if (!username) {
      throw new Error("กรุณากรอกชื่อผู้ใช้งาน");
    }
    const isUsername = /^[a-zA-Z0-9_]+$/.test(username);
    const isEmail = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(username);
    if (!isUsername && !isEmail) {
      throw new Error("ชื่อผู้ใช้งาน (Username) ต้องเป็นภาษาอังกฤษ ตัวเลข ขีดล่าง (_) หรืออยู่ในรูปแบบอีเมลที่ถูกต้อง");
    }
    if (!pass || pass.length < 6) {
      throw new Error("รหัสผ่านต้องมีความยาวอย่างน้อย 6 ตัวอักษร");
    }

    try {
      const settingsRef = doc(db, "users", username, "settings", "general");
      const settingsSnap = await getDocWithTimeout(settingsRef, 6000);
      if (settingsSnap.exists()) {
        throw new Error("ชื่อผู้ใช้งานนี้ถูกใช้งานไปแล้วในระบบ กรุณาใช้ชื่ออื่นในการสมัครสมาชิก");
      }

      // Generate a randomized, scrambled connection code
      const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
      let code = "";
      for (let i = 0; i < 16; i++) {
        code += chars.charAt(Math.floor(Math.random() * chars.length));
      }

      // Initialize the settings doc with default settings, connectionCode, and store the ownerPassword
      const initialSettings: GeneralSettings & { ownerPassword?: string } = {
        ...DEFAULT_SETTINGS,
        storeName: `ร้านค้าของ ${username}`,
        ownerPassword: pass,
        connectionCode: code
      };

      await setDoc(settingsRef, initialSettings);
      
      // Also register the connection code in the shop_codes collection mapping
      await setDoc(doc(db, "shop_codes", code), { ownerUid: username });

      if (autoLogin) {
        // Save credentials in localStorage for automatic recovery on reload
        localStorage.setItem("shiftmaster_login_username", username);
        localStorage.setItem("shiftmaster_login_password", pass);

        // Trigger user login state
        setUser({
          uid: username,
          email: `${username}@shiftmaster.com`,
          displayName: username
        });
      }
    } catch (err: any) {
      console.error("Custom Sign Up Error:", err);
      throw new Error(err?.message || String(err));
    }
  };

  // Custom Sign In - Authenticates using general settings doc inside Firestore
  const signInWithEmail = async (usernameInput: string, pass: string) => {
    setAuthError(null);
    const username = usernameInput.trim().toLowerCase();

    if (!username) {
      throw new Error("กรุณากรอกชื่อผู้ใช้งาน");
    }
    if (!pass) {
      throw new Error("กรุณากรอกรหัสผ่าน");
    }

    try {
      const settingsRef = doc(db, "users", username, "settings", "general");
      const settingsSnap = await getDocWithTimeout(settingsRef, 6000);
      if (!settingsSnap.exists()) {
        throw new Error("ไม่พบข้อมูลชื่อผู้ใช้งานนี้ในระบบ กรุณาตรวจสอบอีกครั้ง หรือสมัครสมาชิกใหม่");
      }

      const data = settingsSnap.data();
      const storedPassword = data.ownerPassword;

      if (!storedPassword || storedPassword !== pass) {
        throw new Error("รหัสผ่านไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง");
      }

      // Save credentials in localStorage for reload recovery
      localStorage.setItem("shiftmaster_login_username", username);
      localStorage.setItem("shiftmaster_login_password", pass);

      // Trigger user login state
      setUser({
        uid: username,
        email: `${username}@shiftmaster.com`,
        displayName: username
      });
    } catch (err: any) {
      console.error("Custom Sign In Error:", err);
      throw new Error(err?.message || String(err));
    }
  };

  // Custom Sign Out
  const signOut = async () => {
    localStorage.removeItem("shiftmaster_login_username");
    localStorage.removeItem("shiftmaster_login_password");
    setUser(null);
  };

  // Reset Password (disabled/mocked for custom username scheme)
  const resetPasswordEmail = async (usernameInput: string) => {
    throw new Error("การรีเซ็ตรหัสผ่านไม่รองรับในโหมดบัญชีผู้ใช้ส่วนตัวด่วนนี้ กรุณาจดจำรหัสผ่านของท่าน");
  };

  const clearAllUserData = async () => {
    const currentUid = user?.uid;
    if (!currentUid) return;
    
    try {
      // Delete all current employees in firestore
      for (const emp of employees) {
        const empRef = doc(db, "users", currentUid, "employees", String(emp.id));
        await deleteDoc(empRef);
      }
      // Delete all current attendance records in firestore
      for (const rec of attendance) {
        const recRef = doc(db, "users", currentUid, "attendanceRecords", String(rec.id));
        await deleteDoc(recRef);
      }
      // Reset settings
      const settingsRef = doc(db, "users", currentUid, "settings", "general");
      const savedPassword = settings.ownerPassword; // Preserve password
      await setDoc(settingsRef, {
        ...DEFAULT_SETTINGS,
        storeName: "", 
        ownerPassword: savedPassword
      });
    } catch (err) {
      console.error("Error clearing all data:", err);
    }
  };

  const changeShopCode = async (newCodeInput: string) => {
    const ownerUid = user?.uid;
    if (!ownerUid) throw new Error("กรุณาเข้าสู่ระบบก่อนทำการเปลี่ยนรหัสเชื่อมต่อ");

    const newCode = newCodeInput.trim();
    if (!newCode) throw new Error("กรุณาระบุรหัสเชื่อมต่อใหม่");
    
    if (!/^[a-zA-Z0-9_]+$/.test(newCode)) {
      throw new Error("รหัสเชื่อมต่อต้องเป็นภาษาอังกฤษ ตัวเลข หรือขีดล่าง (_) เท่านั้น");
    }
    if (newCode.length < 4) {
      throw new Error("รหัสเชื่อมต่อต้องมีความยาวอย่างน้อย 4 ตัวอักษร");
    }

    const oldCode = settings.connectionCode;
    if (newCode === oldCode) {
      return; // No change needed
    }

    try {
      // 1. Check if the new connection code is already registered by someone else
      const mappingRef = doc(db, "shop_codes", newCode);
      const mappingSnap = await getDocWithTimeout(mappingRef, 6000);
      if (mappingSnap.exists()) {
        const existingOwner = mappingSnap.data().ownerUid;
        if (existingOwner && existingOwner !== ownerUid) {
          throw new Error("รหัสเชื่อมต่อนี้ถูกใช้งานไปแล้วในระบบ กรุณาใช้รหัสอื่น");
        }
      }

      // 2. Register the new connection code in shop_codes mapping
      await setDoc(mappingRef, { ownerUid: ownerUid });

      // 3. Delete the old connection code mapping if it exists
      if (oldCode && oldCode !== newCode) {
        const oldMappingRef = doc(db, "shop_codes", oldCode);
        await deleteDoc(oldMappingRef);
      }

      // 4. Update the general settings doc with the new connectionCode
      const settingsRef = doc(db, "users", ownerUid, "settings", "general");
      await setDoc(settingsRef, {
        ...settings,
        connectionCode: newCode
      });

    } catch (err: any) {
      console.error("Change Connection Code Error:", err);
      throw new Error(err?.message || String(err));
    }
  };

  return { 
    isReady, 
    settings, 
    setSettings, 
    employees, 
    setEmployees, 
    attendance, 
    setAttendance, 
    user, 
    authResolved, 
    signInWithEmail, 
    signUpWithEmail, 
    resetPasswordEmail, 
    clearAllUserData, 
    changeShopCode,
    authError, 
    setAuthError,
    signOut
  };
}
