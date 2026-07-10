import { useState, useEffect, SetStateAction, Dispatch } from "react";
import { collection, doc, setDoc, deleteDoc, onSnapshot, getDoc } from "firebase/firestore";
import { onAuthStateChanged, User, signInWithPopup, GoogleAuthProvider } from "firebase/auth";
import { db, auth } from "./firebase";
import { Employee, AttendanceRecord, GeneralSettings } from "./types";
import { DEFAULT_SETTINGS, MOCK_EMPLOYEES, generateMockAttendance } from "./data";

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function useFirebaseData() {
  const [isReady, setIsReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authResolved, setAuthResolved] = useState(false);
  const [settings, setSettingsState] = useState<GeneralSettings>(DEFAULT_SETTINGS);
  const [employees, setEmployeesState] = useState<Employee[]>([]);
  const [attendance, setAttendanceState] = useState<AttendanceRecord[]>([]);

  useEffect(() => {
    let unsubSettings: (() => void) | null = null;
    let unsubEmps: (() => void) | null = null;
    let unsubAtt: (() => void) | null = null;

    const cleanupListeners = () => {
      if (unsubSettings) {
        unsubSettings();
        unsubSettings = null;
      }
      if (unsubEmps) {
        unsubEmps();
        unsubEmps = null;
      }
      if (unsubAtt) {
        unsubAtt();
        unsubAtt = null;
      }
    };

    const unsubAuth = onAuthStateChanged(auth, async (u) => {
      // First, always clean up any existing listeners to prevent leaks or mixed subscriptions
      cleanupListeners();

      // Clear all state immediately to prevent cross-account leakage or visual residue during switch
      setSettingsState(DEFAULT_SETTINGS);
      setEmployeesState([]);
      setAttendanceState([]);
      setIsReady(false);

      setUser(u);
      setAuthResolved(true);

      if (u) {
        // Authenticated! Now setup listeners scoped by user's UID (multi-tenant store isolation)
        try {
          const settingsPath = `users/${u.uid}/settings/general`;
          const settingsRef = doc(db, "users", u.uid, "settings", "general");
          let settingsSnap;
          try {
            settingsSnap = await getDoc(settingsRef);
          } catch (err) {
            handleFirestoreError(err, OperationType.GET, settingsPath);
            return;
          }

          if (!settingsSnap.exists()) {
            try {
              await setDoc(settingsRef, DEFAULT_SETTINGS);
            } catch (err) {
              handleFirestoreError(err, OperationType.WRITE, settingsPath);
              return;
            }
          }
          
          unsubSettings = onSnapshot(settingsRef, (docSnap) => {
             if (docSnap.exists()) {
               setSettingsState(docSnap.data() as GeneralSettings);
             }
          }, (err) => {
             handleFirestoreError(err, OperationType.GET, settingsPath);
          });

          const empsPath = `users/${u.uid}/employees`;
          const empsCollectionRef = collection(db, "users", u.uid, "employees");
          unsubEmps = onSnapshot(empsCollectionRef, (snapshot) => {
             const emps: Employee[] = [];
             snapshot.forEach(d => emps.push(d.data() as Employee));
             setEmployeesState(emps);
          }, (err) => {
             handleFirestoreError(err, OperationType.LIST, empsPath);
          });

          const attPath = `users/${u.uid}/attendanceRecords`;
          const attCollectionRef = collection(db, "users", u.uid, "attendanceRecords");
          unsubAtt = onSnapshot(attCollectionRef, (snapshot) => {
             const recs: AttendanceRecord[] = [];
             snapshot.forEach(d => recs.push(d.data() as AttendanceRecord));
             setAttendanceState(recs);
             setIsReady(true);
          }, (err) => {
             handleFirestoreError(err, OperationType.LIST, attPath);
          });

        } catch(e) {
          console.error("Error setting up listeners", e);
        }
      } else {
        // Clear all state immediately on logout to prevent cross-account leakage
        setSettingsState(DEFAULT_SETTINGS);
        setEmployeesState([]);
        setAttendanceState([]);
        setIsReady(false);
      }
    });

    return () => {
      unsubAuth();
      cleanupListeners();
    };
  }, []);

  const setSettings: Dispatch<SetStateAction<GeneralSettings>> = (action) => {
    setSettingsState((prev) => {
      const next = typeof action === "function" ? action(prev) : action;
      const currentUid = auth.currentUser?.uid;
      if (currentUid) {
        const path = `users/${currentUid}/settings/general`;
        setDoc(doc(db, "users", currentUid, "settings", "general"), next).catch((err) => {
          handleFirestoreError(err, OperationType.WRITE, path);
        });
      }
      return next;
    });
  };

  const setEmployees: Dispatch<SetStateAction<Employee[]>> = (action) => {
    setEmployeesState((prev) => {
      const next = typeof action === "function" ? action(prev) : action;
      const currentUid = auth.currentUser?.uid;
      if (!currentUid) return next;
      
      const addedOrModified = next.filter(n => {
        const p = prev.find(x => x.id === n.id);
        return !p || JSON.stringify(p) !== JSON.stringify(n);
      });
      
      addedOrModified.forEach(emp => {
         const empPath = `users/${currentUid}/employees/${emp.id}`;
         const empRef = doc(db, "users", currentUid, "employees", String(emp.id));
         setDoc(empRef, emp).catch((err) => {
           handleFirestoreError(err, OperationType.WRITE, empPath);
         });
      });

      // Sync deleted employees to Firestore
      const deleted = prev.filter(p => !next.some(n => n.id === p.id));
      deleted.forEach(emp => {
         const empPath = `users/${currentUid}/employees/${emp.id}`;
         const empRef = doc(db, "users", currentUid, "employees", String(emp.id));
         deleteDoc(empRef).catch((err) => {
           handleFirestoreError(err, OperationType.DELETE, empPath);
         });
      });

      return next;
    });
  };

  const setAttendance: Dispatch<SetStateAction<AttendanceRecord[]>> = (action) => {
    setAttendanceState((prev) => {
      const next = typeof action === "function" ? action(prev) : action;
      const currentUid = auth.currentUser?.uid;
      if (!currentUid) return next;
      
      const addedOrModified = next.filter(n => {
        const p = prev.find(x => x.id === n.id);
        return !p || JSON.stringify(p) !== JSON.stringify(n);
      });

      addedOrModified.forEach(rec => {
         const recPath = `users/${currentUid}/attendanceRecords/${rec.id}`;
         const recRef = doc(db, "users", currentUid, "attendanceRecords", String(rec.id));
         setDoc(recRef, rec).catch((err) => {
           handleFirestoreError(err, OperationType.WRITE, recPath);
         });
      });

      return next;
    });
  };

  const signInWithGoogle = () => {
    const provider = new GoogleAuthProvider();
    signInWithPopup(auth, provider).catch(console.error);
  };

  const clearAllUserData = async () => {
    const currentUid = auth.currentUser?.uid;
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
      await setDoc(settingsRef, {
        ...DEFAULT_SETTINGS,
        storeName: "", // Clear completely!
      });
    } catch (err) {
      console.error("Error clearing all data:", err);
    }
  };

  return { isReady, settings, setSettings, employees, setEmployees, attendance, setAttendance, user, authResolved, signInWithGoogle, clearAllUserData };
}
