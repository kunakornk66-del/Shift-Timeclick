import React, { useState, useEffect } from "react";
import { 
  Clock, 
  Users, 
  FileSpreadsheet, 
  Settings, 
  Plus, 
  Trash2, 
  Edit, 
  Check, 
  X, 
  Lock, 
  AlertCircle, 
  Calendar, 
  DollarSign, 
  ChevronRight, 
  ChevronLeft, 
  Save, 
  CheckCircle2, 
  ArrowRightLeft,
  BellRing,
  HelpCircle,
  Eye,
  EyeOff,
  KeyRound,
  MapPin,
  Navigation,
  Menu,
  RotateCw,
  Zap,
  Sparkles,
  Smartphone,
  Share2,
  FileDown
} from "lucide-react";
import { Employee, AttendanceRecord, GeneralSettings, SalaryType } from "./types";
import { DEFAULT_SETTINGS, MOCK_EMPLOYEES, generateMockAttendance } from "./data";
import { calculateAttendanceMinutes, calculateEmployeeMonthlyPayroll, exportToCSV, calculateDistanceMeters, calculateTenure } from "./utils";
import { generateMonthlyPDFReport } from "./pdfReport";
import { useFirebaseData } from "./useFirebase";
import { db, getDocWithTimeout } from "./firebase";
import { collection, doc, onSnapshot, setDoc } from "firebase/firestore";

export default function App() {
  // --- 1. Core State & Data Persistence ---
  const { 
    isReady: firebaseIsReady, 
    settings: firebaseSettings, 
    setSettings, 
    employees: firebaseEmployees, 
    setEmployees, 
    attendance: firebaseAttendance, 
    setAttendance: firebaseSetAttendance, 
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
  } = useFirebaseData();

  // --- Employee Mobile Mode States ---
  const [employeeMode, setEmployeeMode] = useState<boolean>(() => {
    return localStorage.getItem("shiftmaster_employee_mode") === "true";
  });
  const [staffShopId, setStaffShopId] = useState<string>(() => {
    return localStorage.getItem("shiftmaster_staff_shop_id") || "";
  });
  const [resolvedStaffOwnerUid, setResolvedStaffOwnerUid] = useState<string>(() => {
    return localStorage.getItem("shiftmaster_resolved_owner_uid") || "";
  });
  const [staffShopInput, setStaffShopInput] = useState<string>("");
  const [staffShopLoading, setStaffShopLoading] = useState<boolean>(false);
  const [staffShopError, setStaffShopError] = useState<string | null>(null);

  // --- States for editing shop connection code ---
  const [isEditingShopId, setIsEditingShopId] = useState<boolean>(false);
  const [newShopIdInput, setNewShopIdInput] = useState<string>("");
  const [changeShopIdError, setChangeShopIdError] = useState<string | null>(null);
  const [changeShopIdLoading, setChangeShopIdLoading] = useState<boolean>(false);
  const [changeShopIdSuccess, setChangeShopIdSuccess] = useState<boolean>(false);
  
  const [pdfExportLoading, setPdfExportLoading] = useState<boolean>(false);
  const [pdfExportProgress, setPdfExportProgress] = useState<string>("");
  
  const [staffEmployees, setStaffEmployees] = useState<Employee[]>([]);
  const [staffSettings, setStaffSettings] = useState<GeneralSettings>(DEFAULT_SETTINGS);
  const [staffAttendance, setStaffAttendance] = useState<AttendanceRecord[]>([]);
  const [staffReady, setStaffReady] = useState<boolean>(false);
  const [syncTimeoutReached, setSyncTimeoutReached] = useState<boolean>(false);

  const [loginRole, setLoginRole] = useState<"select" | "owner" | "employee">("select");
  const [ownerEmail, setOwnerEmail] = useState<string>("");
  const [ownerPassword, setOwnerPassword] = useState<string>("");
  const [ownerIsRegistering, setOwnerIsRegistering] = useState<boolean>(false);
  const [ownerAuthLoading, setOwnerAuthLoading] = useState<boolean>(false);
  const [ownerLocalError, setOwnerLocalError] = useState<string | null>(null);
  const [ownerSuccessMessage, setOwnerSuccessMessage] = useState<string | null>(null);

  const getDisplayUser = (email: string | null | undefined): string => {
    if (!email) return "ผู้ใช้ระบบ";
    if (email.endsWith("@shiftmaster.com")) {
      return email.split("@")[0];
    }
    return email;
  };

  // Sync / Listen to Firestore data when in Employee Mobile Mode (knowing the connection code)
  useEffect(() => {
    if (!staffShopId) {
      setStaffEmployees([]);
      setStaffSettings(DEFAULT_SETTINGS);
      setStaffAttendance([]);
      setStaffReady(false);
      return;
    }

    setStaffShopLoading(true);
    setStaffShopError(null);

    let unsubSettings: (() => void) | null = null;
    let unsubEmps: (() => void) | null = null;
    let unsubAtt: (() => void) | null = null;

    const startListening = (ownerUid: string) => {
      // 1. Listen to settings
      const settingsRef = doc(db, "users", ownerUid, "settings", "general");
      unsubSettings = onSnapshot(settingsRef, (snap) => {
        if (snap.exists()) {
          setStaffSettings(snap.data() as GeneralSettings);
          setStaffShopError(null);
          setStaffReady(true);
        } else {
          setStaffShopError("ไม่พบรหัสร้านค้านี้ในระบบ กรุณาตรวจสอบอีกครั้ง");
          setStaffReady(false);
        }
        setStaffShopLoading(false);
      }, (err) => {
        console.error(err);
        setStaffShopError("รหัสร้านค้าไม่ถูกต้อง หรือคุณไม่มีสิทธิ์เข้าถึงข้อมูลในขณะนี้");
        setStaffReady(false);
        setStaffShopLoading(false);
      });

      // 2. Listen to employees
      const empsRef = collection(db, "users", ownerUid, "employees");
      unsubEmps = onSnapshot(empsRef, (snap) => {
        const emps: Employee[] = [];
        snap.forEach(d => emps.push(d.data() as Employee));
        setStaffEmployees(emps);
      }, (err) => {
        console.error(err);
      });

      // 3. Listen to attendance records
      const attRef = collection(db, "users", ownerUid, "attendanceRecords");
      unsubAtt = onSnapshot(attRef, (snap) => {
        const recs: AttendanceRecord[] = [];
        snap.forEach(d => recs.push(d.data() as AttendanceRecord));
        setStaffAttendance(recs);
      }, (err) => {
        console.error(err);
      });
    };

    const resolveAndListen = async () => {
      try {
        // First try to look up in shop_codes mapping
        const mappingRef = doc(db, "shop_codes", staffShopId);
        const mappingSnap = await getDocWithTimeout(mappingRef, 6000);
        if (mappingSnap.exists()) {
          const ownerUid = mappingSnap.data().ownerUid;
          if (ownerUid) {
            setResolvedStaffOwnerUid(ownerUid);
            localStorage.setItem("shiftmaster_resolved_owner_uid", ownerUid);
            startListening(ownerUid);
            return;
          }
        }

        // Backward compatibility: If no shop_codes mapping exists, check if the code is a direct username
        const directRef = doc(db, "users", staffShopId, "settings", "general");
        const directSnap = await getDocWithTimeout(directRef, 6000);
        if (directSnap.exists()) {
          setResolvedStaffOwnerUid(staffShopId);
          localStorage.setItem("shiftmaster_resolved_owner_uid", staffShopId);
          startListening(staffShopId);
          return;
        }

        // If neither exists, error out
        setStaffShopError("ไม่พบรหัสร้านค้านี้ในระบบ กรุณาตรวจสอบอีกครั้ง");
        setStaffReady(false);
        setStaffShopLoading(false);
      } catch (err) {
        console.error("Error resolving connection code:", err);
        setStaffShopError("เกิดข้อผิดพลาดในการเชื่อมต่อรหัสร้านค้า");
        setStaffReady(false);
        setStaffShopLoading(false);
      }
    };

    resolveAndListen();

    return () => {
      if (unsubSettings) unsubSettings();
      if (unsubEmps) unsubEmps();
      if (unsubAtt) unsubAtt();
    };
  }, [staffShopId]);

  // Dynamic Proxies to automatically swap database source depending on mode
  const isReady = employeeMode ? staffReady : firebaseIsReady;
  const settings = employeeMode ? staffSettings : firebaseSettings;
  const employees = employeeMode ? staffEmployees : firebaseEmployees;
  const attendance = employeeMode ? staffAttendance : firebaseAttendance;

  // Timeout hook to prevent indefinite loading screens when offline or network drops
  useEffect(() => {
    if (isReady) {
      setSyncTimeoutReached(false);
      return;
    }
    const timer = setTimeout(() => {
      setSyncTimeoutReached(true);
    }, 4500); // 4.5 seconds timeout trigger
    return () => clearTimeout(timer);
  }, [isReady]);

  const setAttendance = (action: React.SetStateAction<AttendanceRecord[]>) => {
    if (employeeMode && staffShopId) {
      setStaffAttendance((prev) => {
        const next = typeof action === "function" ? action(prev) : action;
        
        // Write added/modified records to Firestore directly
        const addedOrModified = next.filter((n) => {
          const p = prev.find((x) => x.id === n.id);
          return !p || JSON.stringify(p) !== JSON.stringify(n);
        });

        const targetUid = resolvedStaffOwnerUid || staffShopId;
        addedOrModified.forEach((rec) => {
          const recRef = doc(db, "users", targetUid, "attendanceRecords", String(rec.id));
          setDoc(recRef, rec).catch((err) => console.error("Error saving attendance record:", err));
        });

        return next;
      });
    } else {
      firebaseSetAttendance(action);
    }
  };


  // --- 2. Active Interface controls ---
  const [activeTab, setActiveTab] = useState<"stamp" | "employees" | "reports" | "settings">("stamp");
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(false);

  // --- Admin Security Mode state ---
  const [isAdminMode, setIsAdminMode] = useState<boolean>(() => {
    const isEmp = localStorage.getItem("shiftmaster_employee_mode") === "true";
    return !isEmp;
  });
  const [showAdminUnlockModal, setShowAdminUnlockModal] = useState<boolean>(false);
  const [adminUnlockInput, setAdminUnlockInput] = useState<string>("");
  const [adminUnlockError, setAdminUnlockError] = useState<string | null>(null);
  const [pendingTab, setPendingTab] = useState<"stamp" | "employees" | "reports" | "settings" | null>(null);
  
  // Custom states for clearing data to avoid window.confirm blocking in iframe
  const [showClearDataModal, setShowClearDataModal] = useState<boolean>(false);
  const [showClearSuccessModal, setShowClearSuccessModal] = useState<boolean>(false);
  const [copiedShopId, setCopiedShopId] = useState<boolean>(false);

  // Custom states for exiting employee mode to avoid window.prompt/alert blocking in iframe
  const [showExitEmployeeModeModal, setShowExitEmployeeModeModal] = useState<boolean>(false);
  const [exitEmployeeModeInput, setExitEmployeeModeInput] = useState<string>("");
  const [exitEmployeeModeError, setExitEmployeeModeError] = useState<string | null>(null);

  const handleTabClick = (tab: "stamp" | "employees" | "reports" | "settings") => {
    setIsSidebarOpen(false);
    if (tab === "stamp") {
      setActiveTab("stamp");
      setPinInput("");
      setSelectedEmpId("");
    } else {
      // If we are in Owner Dashboard (not employee mode), bypass any PIN verification
      if (!employeeMode || isAdminMode) {
        setActiveTab(tab);
      } else {
        setPendingTab(tab);
        setAdminUnlockInput("");
        setAdminUnlockError(null);
        setShowAdminUnlockModal(true);
      }
    }
  };

  const handleVerifyAdminUnlock = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const correctPin = settings.adminPin || "9999";
    if (adminUnlockInput === correctPin) {
      setIsAdminMode(true);
      setShowAdminUnlockModal(false);
      if (pendingTab) {
        setActiveTab(pendingTab);
        setPendingTab(null);
      }
      setAdminUnlockInput("");
      setAdminUnlockError(null);
    } else {
      setAdminUnlockError("รหัสผ่านผู้ดูแลระบบไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง");
    }
  };

  const handleVerifyExitEmployeeMode = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const correctPin = settings.adminPin || "9999";
    if (exitEmployeeModeInput === correctPin) {
      localStorage.removeItem("shiftmaster_employee_mode");
      localStorage.removeItem("shiftmaster_staff_shop_id");
      setEmployeeMode(false);
      setStaffShopId("");
      setLoginRole("select");
      setShowExitEmployeeModeModal(false);
      setExitEmployeeModeInput("");
      setExitEmployeeModeError(null);
    } else {
      setExitEmployeeModeError("รหัสผ่านผู้ดูแลระบบไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง");
    }
  };
  
  // Automatically unlock Admin Mode if we are in Owner view (not Employee Mobile Mode)
  useEffect(() => {
    if (!employeeMode) {
      setIsAdminMode(true);
    } else {
      setIsAdminMode(false);
    }
  }, [employeeMode]);

  // Real Wall Time Clock
  const [wallTime, setWallTime] = useState(new Date());
  useEffect(() => {
    const timer = setInterval(() => {
      setWallTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const getRealLocalDateString = (d: Date) => {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const getRealLocalTimeString = (d: Date) => {
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    return `${hours}:${minutes}`;
  };

  const todayStr = getRealLocalDateString(wallTime);
  const timeStr = getRealLocalTimeString(wallTime);

  // Month-Year View Selector for Payroll Dashboard
  const [reportYear, setReportYear] = useState(new Date().getFullYear());
  const [reportMonth, setReportMonth] = useState(new Date().getMonth() + 1);

  // Stamping view state
  const [selectedEmpId, setSelectedEmpId] = useState<string>("");
  const [pinInput, setPinInput] = useState<string>("");
  const [showPinError, setShowPinError] = useState(false);
  const [stampSuccessMessage, setStampSuccessMessage] = useState<{
    employeeName: string;
    type: "in" | "out";
    time: string;
    status: AttendanceRecord["status"];
    lateMin?: number;
    notes?: string;
  } | null>(null);

  // Employee Edit / Add Modals
  const [showAddEmpModal, setShowAddEmpModal] = useState(false);
  const [showEditEmpModal, setShowEditEmpModal] = useState<Employee | null>(null);
  
  // Employee form state
  const [empFormName, setEmpFormName] = useState("");
  const [empFormRole, setEmpFormRole] = useState("");
  const [empFormPin, setEmpFormPin] = useState("");
  const [empFormSalaryType, setEmpFormSalaryType] = useState<SalaryType>("monthly");
  const [empFormBaseSalary, setEmpFormBaseSalary] = useState(15000);
  const [empFormOtRate, setEmpFormOtRate] = useState(80);
  const [empFormLateDeduction, setEmpFormLateDeduction] = useState(2);
  const [empFormAbsentDeduction, setEmpFormAbsentDeduction] = useState(500);
  const [empFormWorkDays, setEmpFormWorkDays] = useState<number[]>([1, 2, 3, 4, 5]); // Mon-Fri standard default
  const [empFormStartDate, setEmpFormStartDate] = useState("");
  const [empFormPhotoUrl, setEmpFormPhotoUrl] = useState("");

  // Manual Log Corrector Modal (Manager can edit logs of any specific person)
  const [showLogEditorEmpId, setShowLogEditorEmpId] = useState<string | null>(null);
  const [empModalTab, setEmpModalTab] = useState<"dashboard" | "calendar">("dashboard");
  const [manualRecordEdit, setManualRecordEdit] = useState<AttendanceRecord | null>(null);

  // Security pincode visual lock/unlock for logs
  const [showPinForEmployeeList, setShowPinForEmployeeList] = useState<{ [key: string]: boolean }>({});

  // Employee PIN change modal states
  const [showChangePinModal, setShowChangePinModal] = useState<boolean>(false);
  const [changePinEmpId, setChangePinEmpId] = useState<string>("");
  const [newPinInput, setNewPinInput] = useState<string>("");
  const [confirmNewPinInput, setConfirmNewPinInput] = useState<string>("");
  const [changePinError, setChangePinError] = useState<string | null>(null);
  const [changePinSuccess, setChangePinSuccess] = useState<string | null>(null);

  // Expanded attendance history state per employee card
  const [expandedHistoryEmpId, setExpandedHistoryEmpId] = useState<string | null>(null);

  // Custom Employee deletion popup confirmation state
  const [employeeToDelete, setEmployeeToDelete] = useState<{ id: string, name: string } | null>(null);

  // Install guide modal state
  const [showInstallGuideModal, setShowInstallGuideModal] = useState<boolean>(false);
  const [installGuideTab, setInstallGuideTab] = useState<"ios" | "android">("ios");

  // Geolocation/GPS states
  const [gpsChecking, setGpsChecking] = useState<boolean>(false);
  const [gpsErrorModal, setGpsErrorModal] = useState<{
    title: string;
    message: string;
    distance?: number;
    requiredRadius?: number;
  } | null>(null);
  const [adminGpsLoading, setAdminGpsLoading] = useState<boolean>(false);



  // Auto-refresh state for Dashboard
  const [refreshCountdown, setRefreshCountdown] = useState<number>(30);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  // Auto-refresh countdown for employee status dashboard
  useEffect(() => {
    const interval = setInterval(() => {
      setRefreshCountdown((prev) => {
        if (prev <= 1) {
          // Trigger a silent soft refresh
          setIsRefreshing(true);
          setWallTime(new Date());
          setTimeout(() => {
            setIsRefreshing(false);
          }, 800);
          return 30; // Reset countdown
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  const handleManualRefresh = () => {
    setIsRefreshing(true);
    setRefreshCountdown(30);
    // Force set wall time to ensure the clock is absolutely correct
    setWallTime(new Date());
    
    // Simulate real-time re-sync feedback
    setTimeout(() => {
      setIsRefreshing(false);
    }, 800); // 800ms spinner rotation
  };

  // Helper colors for avatars
  const avatarColors = [
    "bg-red-500", "bg-orange-500", "bg-amber-500", 
    "bg-emerald-500", "bg-teal-500", "bg-blue-500", 
    "bg-indigo-500", "bg-violet-500", "bg-purple-500", 
    "bg-pink-500", "bg-rose-500"
  ];

  const getThaiWeekdayName = (dayNumber: number) => {
    const names = ["วันอาทิตย์ (Sunday)", "วันจันทร์ (Monday)", "วันอังคาร (Tuesday)", "วันพุธ (Wednesday)", "วันพฤหัสบดี (Thursday)", "วันศุกร์ (Friday)", "วันเสาร์ (Saturday)"];
    return names[dayNumber] || "";
  };

  const getThaiShortWeekday = (dayNumber: number) => {
    const shortNames = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
    return shortNames[dayNumber];
  };

  const formatThaiDate = (dateStr: string) => {
    const parts = dateStr.split("-");
    if (parts.length !== 3) return dateStr;
    const year = parseInt(parts[0]) + 543; // Thai Buddhist calendar
    const monthsThai = [
      "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
      "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"
    ];
    const month = monthsThai[parseInt(parts[1]) - 1];
    const day = parseInt(parts[2]);
    
    // Get the actual day of week name in Thai
    const d = new Date(dateStr);
    const dayOfWeek = isNaN(d.getTime()) ? 0 : d.getDay();
    const daysThai = [
      "วันอาทิตย์", "วันจันทร์", "วันอังคาร", "วันพุธ", "วันพฤหัสบดี", "วันศุกร์", "วันเสาร์"
    ];
    const dayName = daysThai[dayOfWeek];
    
    return `${dayName} วันที่ ${day} ${month} พ.ศ. ${year}`;
  };

  // --- 4. Stamping Actions ---
  const handlePinKeyPress = (val: string) => {
    setShowPinError(false);
    if (val === "C") {
      setPinInput("");
    } else if (val === "⌫") {
      setPinInput(prev => prev.slice(0, -1));
    } else if (pinInput.length < 4) {
      setPinInput(prev => prev + val);
    }
  };

  const handleViewEmployeeHistory = () => {
    const employee = employees.find(e => e.id === selectedEmpId);
    if (!employee) return;

    if (pinInput !== employee.pin) {
      setShowPinError(true);
      setPinInput("");
      return;
    }

    setShowPinError(false);
    setShowLogEditorEmpId(employee.id);
  };

  const handleOpenChangePinModal = () => {
    const employee = employees.find(e => e.id === selectedEmpId);
    if (!employee) return;

    if (pinInput !== employee.pin) {
      setShowPinError(true);
      setPinInput("");
      return;
    }

    setShowPinError(false);
    setChangePinEmpId(employee.id);
    setNewPinInput("");
    setConfirmNewPinInput("");
    setChangePinError(null);
    setChangePinSuccess(null);
    setShowChangePinModal(true);
  };

  const handleVerifyAndChangePin = (e: React.FormEvent) => {
    e.preventDefault();
    if (newPinInput.length !== 4) {
      setChangePinError("รหัสผ่านใหม่ต้องเป็นตัวเลข 4 หลัก");
      return;
    }
    if (newPinInput !== confirmNewPinInput) {
      setChangePinError("รหัสผ่านใหม่และยืนยันรหัสผ่านไม่ตรงกัน");
      return;
    }

    // Update PIN in employees state
    const updated = employees.map(emp => {
      if (emp.id === changePinEmpId) {
        return {
          ...emp,
          pin: newPinInput
        };
      }
      return emp;
    });
    setEmployees(updated);
    setChangePinSuccess("เปลี่ยนรหัสผ่านเรียบร้อยแล้ว!");
    setPinInput(""); // Clear main PIN input
    setTimeout(() => {
      setShowChangePinModal(false);
      setChangePinEmpId("");
    }, 1500);
  };

  const completeStampAction = (type: "in" | "out", employee: Employee) => {
    const now = new Date();
    const today = getRealLocalDateString(now);
    const time = getRealLocalTimeString(now) + ":00";
    const currentSimTime = getRealLocalTimeString(now);

    // Look for existing attendance record for this person on today
    const existingIndex = attendance.findIndex(a => a.employeeId === employee.id && a.date === today);

    let updatedAttendance = [...attendance];

    if (type === "in") {
      // Clock In
      const attMinutes = calculateAttendanceMinutes(time, null, settings, employee);
      
      const newRecord: AttendanceRecord = {
        id: `rec-${employee.id}-${today}`,
        employeeId: employee.id,
        employeeName: employee.name.split(" ")[0],
        date: today,
        clockIn: time,
        clockOut: null,
        status: attMinutes.status,
        workMinutes: 0,
        otMinutes: 0,
        lateMinutes: attMinutes.lateMinutes,
        deductions: attMinutes.deductions,
        expectedWorkHours: 8
      };

      if (existingIndex > -1) {
        // Overwrite standard clock-in
        updatedAttendance[existingIndex] = {
          ...updatedAttendance[existingIndex],
          clockIn: time,
          status: attMinutes.status,
          lateMinutes: attMinutes.lateMinutes,
          deductions: attMinutes.deductions,
        };
      } else {
        updatedAttendance.push(newRecord);
      }

      setStampSuccessMessage({
        employeeName: employee.name,
        type: "in",
        time: currentSimTime,
        status: attMinutes.status,
        lateMin: attMinutes.lateMinutes
      });

    } else {
      // Clock Out
      let clockInFromRecord: string | null = null;
      if (existingIndex > -1 && updatedAttendance[existingIndex].clockIn) {
        clockInFromRecord = updatedAttendance[existingIndex].clockIn;
      } else {
        // fallback in case they forgot to clock in (auto-assumes standard start but warns)
        clockInFromRecord = settings.workStartTime + ":00";
      }

      // Calculate complete stay
      const attMinutes = calculateAttendanceMinutes(clockInFromRecord!, time, settings, employee);
      
      const updatedRecord: AttendanceRecord = {
        id: existingIndex > -1 ? updatedAttendance[existingIndex].id : `rec-${employee.id}-${today}`,
        employeeId: employee.id,
        employeeName: employee.name.split(" ")[0],
        date: today,
        clockIn: clockInFromRecord,
        clockOut: time,
        status: existingIndex > -1 ? updatedAttendance[existingIndex].status : attMinutes.status,
        workMinutes: attMinutes.workMinutes,
        otMinutes: attMinutes.otMinutes,
        lateMinutes: existingIndex > -1 ? updatedAttendance[existingIndex].lateMinutes : attMinutes.lateMinutes,
        deductions: (existingIndex > -1 ? updatedAttendance[existingIndex].deductions : 0) + (attMinutes.otMinutes > 0 ? 0 : 0), // preserve lateness deduction
        expectedWorkHours: 8
      };

      if (existingIndex > -1) {
        updatedAttendance[existingIndex] = updatedRecord;
      } else {
        updatedAttendance.push(updatedRecord);
      }

      const hourPart = Math.floor(attMinutes.workMinutes / 60);
      const minPart = attMinutes.workMinutes % 60;
      const otHours = Math.floor(attMinutes.otMinutes / 60);
      const otMins = attMinutes.otMinutes % 60;

      setStampSuccessMessage({
        employeeName: employee.name,
        type: "out",
        time: currentSimTime,
        status: updatedRecord.status,
        notes: `เวลางานสุทธิวันนี้: ${hourPart} ชม. ${minPart} นาที ${attMinutes.otMinutes > 0 ? `(โอที: ${otHours} ชม. ${otMins} น.)` : ""}`
      });
    }

    setAttendance(updatedAttendance);
    setPinInput("");
    setSelectedEmpId("");

    // Auto clear success message modal in 5 seconds
    setTimeout(() => {
      setStampSuccessMessage(null);
    }, 6000);
  };

  const handleStampAction = (type: "in" | "out") => {
    const employee = employees.find(e => e.id === selectedEmpId);
    if (!employee) return;

    if (pinInput !== employee.pin) {
      setShowPinError(true);
      setPinInput("");
      return;
    }

    // Correct PIN! Check Geolocation restriction if enabled
    if (settings.enableGPS) {
      setGpsChecking(true);
      
      if (!navigator.geolocation) {
        setGpsChecking(false);
        setGpsErrorModal({
          title: "เบราว์เซอร์หรืออุปกรณ์ของคุณไม่รองรับ GPS",
          message: "ไม่พบการระบุพิกัดในระบบของคุณ โปรดติดต่อผู้ดูแลร้านเพื่อทำการตรวจสอบหรือขอปิดการจำกัดพิกัด"
        });
        return;
      }

      navigator.geolocation.getCurrentPosition(
        (position) => {
          const userLat = position.coords.latitude;
          const userLng = position.coords.longitude;
          const targetLat = settings.gpsLat || 13.7563;
          const targetLng = settings.gpsLng || 100.5018;
          const allowedRadius = settings.gpsRadius || 50;

          const distance = calculateDistanceMeters(userLat, userLng, targetLat, targetLng);

          setGpsChecking(false);

          if (distance > allowedRadius) {
            setGpsErrorModal({
              title: "คุณอยู่นอกพื้นที่ที่กำหนด!",
              message: `ระบบร้านจำกัดให้ลงเวลาในระยะไม่เกิน ${allowedRadius} เมตรจากที่ทำงาน แต่คุณอยู่ห่างออกไปถึง ${distance} เมตร (กรุณาเดินทางเข้ามาใกล้ร้านมากขึ้น)`,
              distance,
              requiredRadius: allowedRadius
            });
            setPinInput("");
            setSelectedEmpId("");
          } else {
            // Success! Proceed to stamp
            completeStampAction(type, employee);
          }
        },
        (error) => {
          setGpsChecking(false);
          let errMsg = "ไม่สามารถยืนยันตำแหน่งของคุณได้ในขณะนี้";
          if (error.code === error.PERMISSION_DENIED) {
            errMsg = "คุณไม่ได้อนุญาตให้เว็บเข้าถึงพิกัดของคุณ (GPS Access Denied) โปรดกดที่ไอคอนแม่กุญแจหน้ารายละเอียด URL ของเบราว์เซอร์ แล้วทำการ 'อนุญาต (Allow)' สิทธิ์ระบุตำแหน่ง จากนั้นลองใหม่อีกครั้ง";
          } else if (error.code === error.POSITION_UNAVAILABLE) {
            errMsg = "พิกัดระบุตำแหน่งเครื่องของคุณไม่มีความแม่นยำหรือสัญญาณขัดข้อง กรุณาลองใหม่อีกครั้ง";
          } else if (error.code === error.TIMEOUT) {
            errMsg = "การดึงตำแหน่งพิกัดหมดเวลา (Timeout) เนื่องจากสัญญาณ GPS อ่อน กรุณายืนนอกอาคารหรือในที่เปิดแล้วลองใหม่อีกครั้ง";
          }
          setGpsErrorModal({
            title: "ไม่สามารถเชื่อมต่อสัญญาณ GPS",
            message: errMsg
          });
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    } else {
      // Proceed directly
      completeStampAction(type, employee);
    }
  };

  // --- 5. Employee Form CRUDS ---
  const resetEmpForm = () => {
    setEmpFormName("");
    setEmpFormRole("");
    setEmpFormPin("");
    setEmpFormSalaryType("monthly");
    setEmpFormBaseSalary(15000);
    setEmpFormOtRate(80);
    setEmpFormLateDeduction(2);
    setEmpFormAbsentDeduction(500);
    setEmpFormWorkDays([1, 2, 3, 4, 5]);
    setEmpFormStartDate(getRealLocalDateString(new Date()));
    setEmpFormPhotoUrl("");
  };

  const handleAddEmployee = (e: React.FormEvent) => {
    e.preventDefault();
    if (!empFormName || !empFormRole || empFormPin.length !== 4) return;

    const color = avatarColors[Math.floor(Math.random() * avatarColors.length)];
    const newEmp: Employee = {
      id: `emp-${Date.now()}`,
      name: empFormName,
      role: empFormRole,
      pin: empFormPin,
      salaryType: empFormSalaryType,
      baseSalary: Number(empFormBaseSalary),
      otRatePerHour: Number(empFormOtRate),
      lateDeductionPerMinute: Number(empFormLateDeduction),
      absentDeductionPerDay: Number(empFormAbsentDeduction),
      workDays: empFormWorkDays,
      isActive: true,
      avatarColor: color,
      createdAt: new Date().toISOString(),
      startDate: empFormStartDate || getRealLocalDateString(new Date()),
      photoUrl: empFormPhotoUrl
    };

    setEmployees(prev => [...prev, newEmp]);
    setShowAddEmpModal(false);
    resetEmpForm();
  };

  const handleSaveEditEmployee = (e: React.FormEvent) => {
    e.preventDefault();
    if (!showEditEmpModal || !empFormName || !empFormRole || empFormPin.length !== 4) return;

    const updated = employees.map(emp => {
      if (emp.id === showEditEmpModal.id) {
        return {
          ...emp,
          name: empFormName,
          role: empFormRole,
          pin: empFormPin,
          salaryType: empFormSalaryType,
          baseSalary: Number(empFormBaseSalary),
          otRatePerHour: Number(empFormOtRate),
          lateDeductionPerMinute: Number(empFormLateDeduction),
          absentDeductionPerDay: Number(empFormAbsentDeduction),
          workDays: empFormWorkDays,
          startDate: empFormStartDate || emp.startDate || getRealLocalDateString(new Date(emp.createdAt)),
          photoUrl: empFormPhotoUrl
        };
      }
      return emp;
    });

    setEmployees(updated);
    setShowEditEmpModal(null);
    resetEmpForm();
  };

  const handleOpenEditModal = (emp: Employee) => {
    setShowEditEmpModal(emp);
    setEmpFormName(emp.name);
    setEmpFormRole(emp.role);
    setEmpFormPin(emp.pin);
    setEmpFormSalaryType(emp.salaryType);
    setEmpFormBaseSalary(emp.baseSalary);
    setEmpFormOtRate(emp.otRatePerHour);
    setEmpFormLateDeduction(emp.lateDeductionPerMinute);
    setEmpFormAbsentDeduction(emp.absentDeductionPerDay);
    setEmpFormWorkDays(emp.workDays);
    setEmpFormStartDate(emp.startDate || getRealLocalDateString(new Date(emp.createdAt)));
    setEmpFormPhotoUrl(emp.photoUrl || "");
  };

  const handleDeleteEmployee = (id: string, name: string) => {
    setEmployeeToDelete({ id, name });
  };

  const handleConfirmDeleteEmployee = () => {
    if (!employeeToDelete) return;
    setEmployees(prev => prev.filter(emp => emp.id !== employeeToDelete.id));
    setEmployeeToDelete(null);
  };

  const handleRestoreEmployee = (id: string) => {
    setEmployees(prev => prev.map(emp => emp.id === id ? { ...emp, isActive: true } : emp));
  };

  const toggleDayInForm = (day: number) => {
    if (empFormWorkDays.includes(day)) {
      setEmpFormWorkDays(prev => prev.filter(d => d !== day));
    } else {
      setEmpFormWorkDays(prev => [...prev, day].sort());
    }
  };

  // --- 6. Manual Attendance Editor & Calendar Management ---
  const handleOpenLogEditor = (empId: string) => {
    setShowLogEditorEmpId(empId);
  };

  const handleSelectDayToEdit = (dateStr: string, empId: string) => {
    const existing = attendance.find(a => a.employeeId === empId && a.date === dateStr);
    const emp = employees.find(e => e.id === empId);
    if (!emp) return;

    if (existing) {
      setManualRecordEdit({ ...existing });
    } else {
      // Build a fresh blank attendance template to correct absences
      setManualRecordEdit({
        id: `rec-${empId}-${dateStr}`,
        employeeId: empId,
        employeeName: emp.name.split(" ")[0],
        date: dateStr,
        clockIn: null,
        clockOut: null,
        status: "absent",
        workMinutes: 0,
        otMinutes: 0,
        lateMinutes: 0,
        deductions: emp.absentDeductionPerDay,
        expectedWorkHours: 8,
        notes: ""
      });
    }
  };

  const handleSaveManualRecord = () => {
    if (!manualRecordEdit) return;

    const emp = employees.find(e => e.id === manualRecordEdit.employeeId);
    if (!emp) return;

    let finalRecord = { ...manualRecordEdit };

    // Calculate details if clock in & clock out both are specified
    if (finalRecord.clockIn && finalRecord.clockIn.trim().length >= 5) {
      // re-calculate standard lateness and stay
      const timeIn = finalRecord.clockIn.includes(":") && finalRecord.clockIn.split(":").length === 2 ? finalRecord.clockIn + ":00" : finalRecord.clockIn;
      const timeOut = finalRecord.clockOut && finalRecord.clockOut.length >= 5 ? (finalRecord.clockOut.split(":").length === 2 ? finalRecord.clockOut + ":00" : finalRecord.clockOut) : null;
      
      const calcs = calculateAttendanceMinutes(timeIn, timeOut, settings, emp);
      
      finalRecord.clockIn = timeIn;
      finalRecord.clockOut = timeOut;
      finalRecord.workMinutes = calcs.workMinutes;
      finalRecord.otMinutes = calcs.otMinutes;
      finalRecord.lateMinutes = calcs.lateMinutes;
      
      // If manual notes are present, keep them. Maintain custom status choices
      if (
        finalRecord.status !== "absent" && 
        finalRecord.status !== "rest_day" &&
        finalRecord.status !== "sick_leave" &&
        finalRecord.status !== "personal_leave" &&
        finalRecord.status !== "vacation_leave"
      ) {
        finalRecord.status = calcs.status;
        finalRecord.deductions = calcs.deductions;
      }
    } else {
      // If both are empty, status must be absent, rest_day, or half_day/leaves
      finalRecord.clockIn = null;
      finalRecord.clockOut = null;
      finalRecord.workMinutes = 0;
      finalRecord.otMinutes = 0;
      finalRecord.lateMinutes = 0;
      if (finalRecord.status === "absent") {
        finalRecord.deductions = emp.absentDeductionPerDay;
      } else if (finalRecord.status === "sick_leave") {
        finalRecord.deductions = settings.deductSickLeave ? emp.absentDeductionPerDay : 0;
      } else if (finalRecord.status === "personal_leave") {
        finalRecord.deductions = settings.deductPersonalLeave !== false ? emp.absentDeductionPerDay : 0;
      } else if (finalRecord.status === "vacation_leave") {
        finalRecord.deductions = settings.deductVacationLeave ? emp.absentDeductionPerDay : 0;
      } else {
        finalRecord.deductions = 0;
      }
    }

    finalRecord.isManuallyEdited = true;

    // Save
    const existingIndex = attendance.findIndex(a => a.employeeId === finalRecord.employeeId && a.date === finalRecord.date);
    let updated = [...attendance];
    if (existingIndex > -1) {
      updated[existingIndex] = finalRecord;
    } else {
      updated.push(finalRecord);
    }

    setAttendance(updated);
    setManualRecordEdit(null);
  };

  // --- 7. Payroll Calculations ---
  // Calculates live aggregates for active/selected month (reportYear + reportMonth)
  const activeMonthPayroll = employees
    .filter(emp => emp.isActive)
    .map(emp => calculateEmployeeMonthlyPayroll(emp, attendance, reportYear, reportMonth, settings));

  // Compute Overall Store Summaries
  const summaryTotalSalaryBudget = activeMonthPayroll.reduce((sum, p) => sum + p.netSalary, 0);
  const summaryTotalOtPay = activeMonthPayroll.reduce((sum, p) => sum + p.otEarnings, 0);
  const summaryTotalFines = activeMonthPayroll.reduce((sum, p) => sum + p.totalDeductions, 0);
  const summaryTotalOTHours = activeMonthPayroll.reduce((sum, p) => sum + p.otHours, 0);

  // Download Report Excel CSV
  const triggerExcelExport = () => {
    exportToCSV(activeMonthPayroll, reportYear, reportMonth, settings.storeName || "Shop");
  };

  // Download Report PDF
  const triggerPDFExport = async () => {
    setPdfExportLoading(true);
    setPdfExportProgress("กำลังเตรียมสร้างเอกสาร PDF...");
    try {
      await generateMonthlyPDFReport(
        activeMonthPayroll,
        reportYear,
        reportMonth,
        settings,
        (status) => setPdfExportProgress(status)
      );
    } catch (err) {
      console.error("PDF Export Error:", err);
    } finally {
      setPdfExportLoading(false);
      setPdfExportProgress("");
    }
  };

  const handleSaveNewShopId = async () => {
    setChangeShopIdError(null);
    setChangeShopIdSuccess(false);
    
    const targetCode = newShopIdInput.trim();
    if (!targetCode) {
      setChangeShopIdError("กรุณากรอกรหัสเชื่อมต่อใหม่");
      return;
    }
    if (!/^[a-zA-Z0-9_]+$/.test(targetCode)) {
      setChangeShopIdError("รหัสเชื่อมต่อต้องเป็นภาษาอังกฤษ ตัวเลข หรือขีดล่าง (_) เท่านั้น");
      return;
    }
    if (targetCode.length < 4) {
      setChangeShopIdError("รหัสเชื่อมต่อต้องมีความยาวอย่างน้อย 4 ตัวอักษร");
      return;
    }
    if (targetCode === settings.connectionCode) {
      setIsEditingShopId(false);
      return;
    }

    setChangeShopIdLoading(true);
    try {
      if (changeShopCode) {
        await changeShopCode(targetCode);
        setChangeShopIdSuccess(true);
        setIsEditingShopId(false);
        setTimeout(() => setChangeShopIdSuccess(false), 5000);
      }
    } catch (err: any) {
      setChangeShopIdError(err.message || "เกิดข้อผิดพลาดในการเปลี่ยนรหัสเชื่อมต่อ");
    } finally {
      setChangeShopIdLoading(false);
    }
  };

  if (!authResolved) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100 text-slate-600 font-sans">
        <div className="flex flex-col items-center">
          <Clock className="w-12 h-12 mb-4 text-indigo-500 animate-pulse" />
          <p className="text-lg">กำลังตรวจสอบสิทธิ์เข้าใช้งาน...</p>
        </div>
      </div>
    );
  }

  if (!user && !employeeMode) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-800 font-sans p-4">
        <div className="bg-white p-8 rounded-3xl shadow-xl max-w-md w-full border border-slate-200/80 relative overflow-hidden">
          <div className="absolute top-0 inset-x-0 h-1.5 bg-indigo-600"></div>

          <div className="w-16 h-16 bg-indigo-50 text-indigo-600 rounded-2xl flex items-center justify-center mx-auto mb-6 transform rotate-12">
            <Clock className="w-8 h-8 -rotate-12" />
          </div>

          <h2 className="text-2xl font-black mb-1 text-slate-900 text-center">ShiftMaster Pro</h2>
          <p className="text-slate-500 mb-8 text-xs text-center">ระบบลงเวลางานและคำนวณเงินเดือนพนักงานอัจฉริยะ</p>

          {authError && (
            <div className="mb-6 p-4 bg-rose-50 border border-rose-200 rounded-2xl text-left">
              <div className="flex items-start gap-2.5">
                <div className="p-1 bg-rose-100 text-rose-600 rounded-lg shrink-0 mt-0.5">
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                  </svg>
                </div>
                <div className="flex-1">
                  <h4 className="text-xs font-bold text-rose-800">พบปัญหาในการเข้าสู่ระบบด้วย Google</h4>
                  <p className="text-[11px] text-rose-600 mt-1 leading-relaxed whitespace-pre-wrap">{authError}</p>
                </div>
              </div>
              <div className="mt-3 flex gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(window.location.hostname);
                  }}
                  className="px-2.5 py-1 bg-white hover:bg-slate-50 text-slate-700 rounded-lg text-[10px] font-bold border border-slate-200 transition cursor-pointer"
                >
                  คัดลอกโดเมน
                </button>
                <button
                  type="button"
                  onClick={() => setAuthError(null)}
                  className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[10px] font-bold transition cursor-pointer"
                >
                  รับทราบ
                </button>
              </div>
            </div>
          )}

          {loginRole === "select" && (
            <div className="space-y-3">
              <button 
                type="button"
                onClick={() => setLoginRole("employee")}
                className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3.5 px-4 rounded-2xl transition flex items-center justify-center gap-2 cursor-pointer shadow-md shadow-indigo-950/10"
              >
                <Clock className="w-4 h-4" />
                <span>สำหรับพนักงาน (ลงเวลาผ่านมือถือส่วนตัว)</span>
              </button>
              
              <div className="flex items-center my-4">
                <div className="flex-1 h-px bg-slate-200"></div>
                <span className="px-3 text-[10px] text-slate-400 font-semibold uppercase tracking-wider">หรือ</span>
                <div className="flex-1 h-px bg-slate-200"></div>
              </div>

              <button 
                type="button"
                onClick={() => setLoginRole("owner")}
                className="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold py-3.5 px-4 rounded-2xl transition flex items-center justify-center gap-2 cursor-pointer"
              >
                <Users className="w-4 h-4" />
                <span>สำหรับเจ้าของร้าน (จัดการระบบ & เงินเดือน)</span>
              </button>
            </div>
          )}

          {loginRole === "owner" && (
            <div className="space-y-4 text-left">
              <h3 className="text-lg font-bold text-slate-900 text-center mb-1">
                {ownerIsRegistering ? "ลงทะเบียนเจ้าของร้านใหม่" : "เข้าสู่ระบบเจ้าของร้าน"}
              </h3>
              <p className="text-xs text-slate-500 text-center mb-4 leading-relaxed">
                {ownerIsRegistering 
                  ? "ลงทะเบียนง่ายๆ เป็น Username และ Password เฉยๆ ได้เลย (ไม่ต้องใช้ Email!)" 
                  : "เข้าสู่ระบบเพื่อจัดการข้อมูลพนักงาน คำนวณรายได้ ค่าล่วงเวลา และดูสรุป"}
              </p>

              {/* Instant Auto-Account Creation Card */}
              <div className="p-4 bg-gradient-to-r from-indigo-50 to-purple-50 border border-indigo-100 rounded-2xl relative overflow-hidden shadow-xs mb-2">
                <div className="absolute top-0 right-0 p-1.5 text-indigo-500/10 select-none pointer-events-none">
                  <Zap className="w-12 h-12" />
                </div>
                <div className="relative">
                  <div className="flex items-center gap-1.5 text-indigo-700 font-bold text-xs mb-1">
                    <Zap className="w-3.5 h-3.5 fill-indigo-100" />
                    <span>⚡️ เข้าใช้งานด่วนใน 1 วินาที! (แนะนำที่สุด)</span>
                  </div>
                  <p className="text-[10px] text-slate-500 mb-2.5 leading-relaxed">
                    ระบบจะสุ่มสร้างบัญชีร้านค้าส่วนตัวของท่านบน Cloud ของ Firebase ให้ทันทีโดยไม่ต้องระบุอีเมล/รหัสผ่าน และใช้ฟีเจอร์ได้ครบถ้วนรวมถึงสแกน QR Code!
                  </p>
                  <button
                    type="button"
                    disabled={ownerAuthLoading}
                    onClick={async () => {
                      setOwnerLocalError(null);
                      setOwnerSuccessMessage(null);
                      setOwnerAuthLoading(true);
                      try {
                        // Generate a highly secure, scrambled, unguessable random string (alphanumeric, 16 chars) like standard Firebase UIDs
                        const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
                        let randStr = "";
                        for (let i = 0; i < 16; i++) {
                          randStr += chars.charAt(Math.floor(Math.random() * chars.length));
                        }
                        const generatedUsername = randStr;
                        const defaultPassword = `shift${randStr.substring(0, 8)}`;
                        
                        await signUpWithEmail(generatedUsername, defaultPassword);
                        
                        localStorage.setItem("shiftmaster_auto_password", defaultPassword);
                        localStorage.setItem("shiftmaster_auto_username", generatedUsername);
                      } catch (err: any) {
                        setOwnerLocalError(err.message || "เกิดข้อผิดพลาดในการสร้างบัญชีด่วน");
                      } finally {
                        setOwnerAuthLoading(false);
                      }
                    }}
                    className="w-full py-2.5 px-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-[11px] transition flex items-center justify-center gap-1.5 cursor-pointer shadow-sm disabled:opacity-50"
                  >
                    {ownerAuthLoading ? (
                      <span className="flex items-center gap-1">
                        <svg className="animate-spin h-3.5 w-3.5 text-white" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                        </svg>
                        กำลังสร้างบัญชีร้านค้า...
                      </span>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                        <span>กดปุ่มนี้เพื่อสร้างร้านและเข้าใช้งานทันที</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center my-3">
                <div className="flex-1 h-px bg-slate-200"></div>
                <span className="px-2.5 text-[9px] text-slate-400 font-bold uppercase tracking-wider">หรือเข้าใช้ด้วยบัญชีของท่าน</span>
                <div className="flex-1 h-px bg-slate-200"></div>
              </div>

              {/* Toggle Tab */}
              <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-xl mb-4">
                <button
                  type="button"
                  onClick={() => {
                    setOwnerIsRegistering(false);
                    setOwnerLocalError(null);
                    setOwnerSuccessMessage(null);
                    setOwnerEmail("");
                    setOwnerPassword("");
                  }}
                  className={`py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                    !ownerIsRegistering
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  เข้าสู่ระบบ
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOwnerIsRegistering(true);
                    setOwnerLocalError(null);
                    setOwnerSuccessMessage(null);
                    setOwnerEmail("");
                    setOwnerPassword("");
                  }}
                  className={`py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                    ownerIsRegistering
                      ? "bg-white text-indigo-600 shadow-xs"
                      : "text-slate-500 hover:text-indigo-600"
                  }`}
                >
                  สมัครสมาชิกใหม่
                </button>
              </div>

              {/* Local Error */}
              {ownerLocalError && (
                <div className="p-3 bg-red-50 border border-red-100 rounded-xl text-[11px] text-red-600 flex items-start gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="whitespace-pre-wrap">{ownerLocalError}</span>
                </div>
              )}

              {/* Local Success Message */}
              {ownerSuccessMessage && (
                <div className="p-3 bg-emerald-50 border border-emerald-100 rounded-xl text-[11px] text-emerald-700 flex items-start gap-1.5">
                  <div className="p-0.5 bg-emerald-100 text-emerald-600 rounded shrink-0">
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                    </svg>
                  </div>
                  <span>{ownerSuccessMessage}</span>
                </div>
              )}

              {/* Form Fields */}
              <form 
                onSubmit={async (e) => {
                  e.preventDefault();
                  setOwnerLocalError(null);

                  if (!ownerEmail.trim()) {
                    setOwnerLocalError("กรุณากรอกชื่อผู้ใช้งาน หรือ อีเมล");
                    return;
                  }
                  if (!ownerPassword) {
                    setOwnerLocalError("กรุณากรอกรหัสผ่าน");
                    return;
                  }
                  if (ownerPassword.length < 6) {
                    setOwnerLocalError("รหัสผ่านต้องมีความยาวอย่างน้อย 6 ตัวอักษร");
                    return;
                  }

                  setOwnerAuthLoading(true);
                  try {
                    if (ownerIsRegistering) {
                      await signUpWithEmail(ownerEmail.trim(), ownerPassword, false);
                      setOwnerEmail("");
                      setOwnerPassword("");
                      setOwnerIsRegistering(false);
                      setOwnerSuccessMessage("สมัครสมาชิกสำเร็จเรียบร้อยแล้ว! 🎉 กรุณากรอกชื่อผู้ใช้และรหัสผ่านเพื่อเข้าสู่ระบบ");
                    } else {
                      await signInWithEmail(ownerEmail.trim(), ownerPassword);
                    }
                  } catch (err: any) {
                    setOwnerLocalError(err.message || "เกิดข้อผิดพลาดในการตรวจสอบสิทธิ์");
                  } finally {
                    setOwnerAuthLoading(false);
                  }
                }}
                className="space-y-3.5"
                autoComplete="off"
              >
                {/* Dummy hidden inputs to prevent modern browsers from autofilling saved credentials */}
                <input type="text" name="prevent_autofill_username" style={{ display: "none" }} />
                <input type="password" name="prevent_autofill_password" style={{ display: "none" }} />
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                    {ownerIsRegistering ? "ชื่อผู้ใช้งานที่ต้องการ (Username)" : "ชื่อผู้ใช้งาน (Username) หรือ อีเมล"}
                  </label>
                  <input
                    type="text"
                    placeholder={ownerIsRegistering ? "ตั้งชื่อผู้ใช้เป็นภาษาอังกฤษ เช่น somchai (ไม่ต้องใส่อีเมล)" : "เช่น somchai หรือ owner@mail.com"}
                    value={ownerEmail}
                    onChange={(e) => setOwnerEmail(e.target.value)}
                    required
                    autoComplete="off"
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs focus:outline-none focus:border-indigo-600 bg-slate-50 focus:bg-white"
                  />
                  {ownerIsRegistering && (
                    <span className="text-[10px] text-indigo-600 font-semibold block mt-1">
                      ✨ สมัครสมาชิกง่ายๆ ด้วย Username และ Password ไม่ต้องกรอกอีเมล!
                    </span>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                    {ownerIsRegistering ? "รหัสผ่านที่ต้องการ (Password)" : "รหัสผ่าน (Password)"}
                  </label>
                  <input
                    type="password"
                    placeholder="รหัสผ่านอย่างน้อย 6 ตัวอักษร"
                    value={ownerPassword}
                    onChange={(e) => setOwnerPassword(e.target.value)}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs focus:outline-none focus:border-indigo-600 bg-slate-50 focus:bg-white"
                  />
                </div>

                {!ownerIsRegistering && (
                  <div className="flex justify-end -mt-2 mb-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        setOwnerLocalError(null);
                        setOwnerSuccessMessage(null);
                        if (!ownerEmail.trim()) {
                          setOwnerLocalError("กรุณากรอกชื่อผู้ใช้งานหรืออีเมลร้านค้าของคุณด้านบนก่อน แล้วจึงกดปุ่ม 'ลืมรหัสผ่าน?' เพื่อรับลิงก์รีเซ็ต");
                          return;
                        }
                        setOwnerAuthLoading(true);
                        try {
                          await resetPasswordEmail(ownerEmail.trim());
                          setOwnerSuccessMessage("ส่งลิงก์สำหรับตั้งรหัสผ่านใหม่เรียบร้อยแล้ว! (เฉพาะผู้ใช้งานที่ระบุเป็นอีเมลจริงเท่านั้น) กรุณาตรวจสอบกล่องข้อความของคุณ");
                        } catch (err: any) {
                          setOwnerLocalError(err.message || "เกิดข้อผิดพลาดในการส่งอีเมลรีเซ็ตรหัสผ่าน");
                        } finally {
                          setOwnerAuthLoading(false);
                        }
                      }}
                      className="text-indigo-600 hover:text-indigo-700 hover:underline text-[10px] font-bold transition cursor-pointer"
                    >
                      ลืมรหัสผ่าน?
                    </button>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={ownerAuthLoading}
                  className={`w-full py-3 px-4 font-bold rounded-2xl text-xs transition flex items-center justify-center gap-2 cursor-pointer shadow-md ${
                    ownerIsRegistering 
                      ? "bg-indigo-600 hover:bg-indigo-700 text-white shadow-indigo-950/10" 
                      : "bg-slate-900 hover:bg-slate-800 text-white shadow-slate-950/25"
                  } disabled:opacity-50`}
                >
                  {ownerAuthLoading ? (
                    <span className="flex items-center gap-1.5">
                      <svg className="animate-spin h-4 w-4 text-white" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                      </svg>
                      กำลังดำเนินการ...
                    </span>
                  ) : (
                    <span>{ownerIsRegistering ? "สมัครสมาชิกและเริ่มใช้งาน" : "เข้าสู่ระบบร้านค้า"}</span>
                  )}
                </button>
              </form>

              <button 
                type="button"
                onClick={() => {
                  setLoginRole("select");
                  setOwnerLocalError(null);
                  setOwnerEmail("");
                  setOwnerPassword("");
                }}
                className="w-full border border-slate-200 hover:bg-slate-50 text-slate-500 font-semibold py-2 px-4 rounded-xl text-xs transition cursor-pointer text-center"
              >
                ย้อนกลับ
              </button>
            </div>
          )}

          {loginRole === "employee" && (
            <div className="space-y-4 text-left">
              <h3 className="text-lg font-bold text-slate-900 mb-1 text-center">สแตมป์งานด้วยมือถือตนเอง</h3>
              <p className="text-xs text-slate-500 mb-4 text-center">
                กรุณากรอกรหัสร้านค้าที่ได้รับจากเจ้าของร้าน เพื่อทำการเชื่อมต่อกับฐานข้อมูลเวลาทำงานของร้านค้าคุณ
              </p>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">รหัสร้านค้า (Shop Code / ID)</label>
                <input 
                  type="text"
                  placeholder="เช่น AIS-DEV-..."
                  className="w-full border border-slate-300 rounded-2xl px-3 py-3 text-xs font-mono focus:outline-none focus:border-indigo-600 bg-slate-50 focus:bg-white"
                  value={staffShopInput}
                  onChange={(e) => {
                    setStaffShopInput(e.target.value);
                    setStaffShopError(null);
                  }}
                />
              </div>

              {staffShopError && (
                <div className="bg-red-50 border border-red-100 rounded-xl p-3 text-[11px] text-red-600 flex items-start gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{staffShopError}</span>
                </div>
              )}

              <button 
                type="button"
                onClick={() => {
                  if (!staffShopInput.trim()) {
                    setStaffShopError("กรุณากรอกรหัสร้านค้า");
                    return;
                  }
                  localStorage.setItem("shiftmaster_staff_shop_id", staffShopInput.trim());
                  localStorage.setItem("shiftmaster_employee_mode", "true");
                  setStaffShopId(staffShopInput.trim());
                  setEmployeeMode(true);
                }}
                className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3 px-4 rounded-2xl transition flex items-center justify-center gap-2 cursor-pointer shadow-md shadow-indigo-950/10"
              >
                <span>เชื่อมต่อระบบร้านค้า</span>
              </button>

              <button 
                type="button"
                onClick={() => setLoginRole("select")}
                className="w-full border border-slate-200 hover:bg-slate-50 text-slate-600 font-semibold py-3 px-4 rounded-xl text-xs transition cursor-pointer text-center"
              >
                ย้อนกลับ
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!isReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100 text-slate-600 font-sans p-4">
        <div className="flex flex-col items-center max-w-sm w-full text-center bg-white p-8 rounded-3xl shadow-xl border border-slate-200/80 animate-scaleUp">
          <Clock className="w-14 h-14 mb-4 text-indigo-500 animate-pulse animate-duration-1000" />
          <h3 className="text-lg font-bold text-slate-900 mb-2">กำลังซิงค์ข้อมูลลงเครื่อง...</h3>
          
          {employeeMode && (
            <div className="w-full mt-2">
              <p className="text-xs text-slate-500 bg-slate-50 rounded-xl py-2 px-3 border border-slate-100 font-mono mb-4 break-all">
                รหัสเชื่อมต่อที่ใช้: <span className="font-bold text-slate-800">{staffShopId}</span>
              </p>
              
              {staffShopError ? (
                <div className="bg-red-50 border border-red-150 rounded-2xl p-4 text-xs text-red-600 mb-5 text-left flex items-start gap-2.5 animate-fadeIn">
                  <AlertCircle className="w-5 h-5 shrink-0 text-red-500 mt-0.5" />
                  <div>
                    <span className="font-bold block mb-0.5">เชื่อมต่อล้มเหลว</span>
                    <span>{staffShopError}</span>
                  </div>
                </div>
              ) : syncTimeoutReached ? (
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs text-amber-700 mb-5 text-left flex items-start gap-2.5 animate-fadeIn">
                  <AlertCircle className="w-5 h-5 shrink-0 text-amber-500 mt-0.5" />
                  <div>
                    <span className="font-bold block mb-0.5">ใช้เวลาเชื่อมต่อนานผิดปกติ</span>
                    <span>ไม่สามารถติดต่อฐานข้อมูลได้ทันที กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ต หรือลองเปลี่ยนรหัสเชื่อมต่ออื่น</span>
                  </div>
                </div>
              ) : null}

              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => {
                    // Reset everything back to selection screen
                    localStorage.removeItem("shiftmaster_employee_mode");
                    localStorage.removeItem("shiftmaster_staff_shop_id");
                    localStorage.removeItem("shiftmaster_resolved_owner_uid");
                    setEmployeeMode(false);
                    setStaffShopId("");
                    setResolvedStaffOwnerUid("");
                    setStaffShopError(null);
                    setLoginRole("employee"); // Send back to employee entry screen
                  }}
                  className="w-full py-3 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-xs transition cursor-pointer flex items-center justify-center gap-1.5 shadow-sm"
                >
                  ✏️ แก้ไขรหัสเชื่อมต่อ / ย้อนกลับ
                </button>
              </div>
            </div>
          )}

          {!employeeMode && (
            <div className="w-full mt-2">
              {syncTimeoutReached ? (
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs text-amber-700 mb-4 text-left flex items-start gap-2.5 animate-fadeIn">
                  <AlertCircle className="w-5 h-5 shrink-0 text-amber-500 mt-0.5" />
                  <div>
                    <span className="font-bold block mb-0.5">เชื่อมต่อนานผิดปกติ</span>
                    <span>ระบบไม่สามารถเชื่อมต่อฐานข้อมูลได้ กรุณาตรวจสอบอินเทอร์เน็ตของท่าน หรือสลับบัญชีผู้ใช้</span>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-400 mt-2 mb-4">
                  กำลังดาวน์โหลดข้อมูลร้านค้าและเวลาเข้างานเพื่อความแม่นยำ กรุณารอสักครู่...
                </p>
              )}

              <div className="flex flex-col gap-2 w-full">
                <button
                  type="button"
                  onClick={() => {
                    signOut();
                    setOwnerEmail("");
                    setOwnerPassword("");
                    setLoginRole("select");
                  }}
                  className="w-full py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition cursor-pointer flex items-center justify-center gap-1.5 border border-slate-200 shadow-sm"
                >
                  🚪 ออกจากระบบ / กลับหน้าแรก
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div id="app-root" className="flex h-screen bg-slate-50 font-sans text-slate-800 overflow-hidden antialiased relative">
      {/* Sidebar Backdrop Overlay on Mobile */}
      {isSidebarOpen && (
        <div 
          className="fixed inset-0 bg-black/60 backdrop-blur-xs z-40 lg:hidden transition-opacity duration-300"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside className={`fixed inset-y-0 left-0 w-64 bg-slate-900 text-white flex flex-col shrink-0 overflow-y-auto z-50 lg:static lg:translate-x-0 transition-transform duration-300 ease-in-out ${
        isSidebarOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full"
      }`}>
        <div className="p-6 flex items-center justify-between border-b border-slate-800/60">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-indigo-500 rounded-lg flex items-center justify-center font-bold text-xl shrink-0">S</div>
            <h1 className="text-xl font-bold tracking-tight">ShiftMaster <span className="text-indigo-400">Pro</span></h1>
          </div>
          {/* Mobile Close Button */}
          <button 
            onClick={() => setIsSidebarOpen(false)}
            className="p-1.5 rounded-lg hover:bg-slate-800 lg:hidden text-slate-400 hover:text-white cursor-pointer transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <nav className="flex-1 px-4 space-y-2 mt-6 text-left">
          <button
            onClick={() => handleTabClick("stamp")}
            className={`w-full flex items-center justify-start gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
              activeTab === "stamp" ? "bg-indigo-600 text-white shadow-lg shadow-indigo-900/50" : "hover:bg-slate-800 text-slate-400"
            }`}
          >
            <Clock className="w-5 h-5 opacity-80" />
            <span>Dashboard</span>
          </button>
          
          {!employeeMode && (
            <>
              <button
                onClick={() => handleTabClick("employees")}
                className={`w-full flex items-center justify-between px-4 py-3 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                  activeTab === "employees" ? "bg-indigo-600 text-white shadow-lg shadow-indigo-900/50" : "hover:bg-slate-800 text-slate-400"
                }`}
              >
                <div className="flex items-center gap-3">
                  <Users className="w-5 h-5 opacity-80" />
                  <span>Staff Management</span>
                </div>
              </button>
              <button
                onClick={() => handleTabClick("reports")}
                className={`w-full flex items-center justify-between px-4 py-3 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                  activeTab === "reports" ? "bg-indigo-600 text-white shadow-lg shadow-indigo-900/50" : "hover:bg-slate-800 text-slate-400"
                }`}
              >
                <div className="flex items-center gap-3">
                  <FileSpreadsheet className="w-5 h-5 opacity-80" />
                  <span>Payroll & OT</span>
                </div>
              </button>
              <button
                onClick={() => handleTabClick("settings")}
                className={`w-full flex items-center justify-between px-4 py-3 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                  activeTab === "settings" ? "bg-indigo-600 text-white shadow-lg shadow-indigo-900/50" : "hover:bg-slate-800 text-slate-400"
                }`}
              >
                <div className="flex items-center gap-3">
                  <Settings className="w-5 h-5 opacity-80" />
                  <span>ตั้งค่าระบบ</span>
                </div>
              </button>
            </>
          )}
        </nav>
        <div className="p-6 space-y-4">
          {employeeMode ? (
            <div className="space-y-4">
              <div className="bg-slate-800/40 border border-slate-700/30 rounded-2xl p-3 flex flex-col gap-1 text-left">
                <span className="text-[10px] uppercase tracking-wider font-semibold text-indigo-400">สถานะการเชื่อมต่อ</span>
                <span className="text-xs font-bold text-white truncate">{settings.storeName || "กำลังโหลดร้านค้า..."}</span>
                <span className="text-[10px] text-slate-400 font-mono truncate">ID: {staffShopId}</span>
              </div>
              
              <button 
                onClick={() => setShowInstallGuideModal(true)}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white shadow-md shadow-indigo-900/50 transition text-sm font-medium cursor-pointer"
              >
                <span>📱 ติดตั้งแอปบนมือถือ</span>
              </button>

              <button 
                onClick={() => {
                  setExitEmployeeModeInput("");
                  setExitEmployeeModeError(null);
                  setShowExitEmployeeModeModal(true);
                }}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-red-800 text-red-400 hover:text-white hover:bg-red-950 transition text-sm font-medium cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>ออกจากโหมดพนักงาน</span>
              </button>
            </div>
          ) : (
            <>
              {/* User profile info */}
              {user && (
                <div className="space-y-2">
                  <div className="bg-slate-800/40 border border-slate-700/30 rounded-2xl p-3 flex items-center gap-3">
                    {user.photoURL ? (
                      <img 
                        src={user.photoURL} 
                        alt={user.displayName || "User"} 
                        className="w-9 h-9 rounded-full border border-slate-700 select-none pointer-events-none" 
                        referrerPolicy="no-referrer" 
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-slate-700 flex items-center justify-center font-bold text-xs text-indigo-400 select-none">
                        {getDisplayUser(user.email).charAt(0).toUpperCase() || "U"}
                      </div>
                    )}
                    <div className="flex flex-col min-w-0 text-left">
                      <span className="text-[11px] uppercase tracking-wider font-semibold text-slate-400 block">บัญชีปัจจุบัน</span>
                      <span className="text-xs font-semibold text-slate-200 truncate block">{user.displayName || getDisplayUser(user.email)}</span>
                      {!user.email?.endsWith("@shiftmaster.com") && (
                        <span className="text-[10px] text-slate-400 truncate block">{user.email}</span>
                      )}
                    </div>
                  </div>

                  {/* Show credentials info if they logged in with auto account or custom username */}
                  {user.email?.endsWith("@shiftmaster.com") && (
                    <div className="bg-amber-500/10 border border-amber-500/15 rounded-2xl p-3 text-left">
                      <div className="flex items-center gap-1 text-amber-400 font-bold text-xs mb-1">
                        <Sparkles className="w-3.5 h-3.5 fill-amber-500/10 shrink-0" />
                        <span>ข้อมูลบัญชีร้านค้าของท่าน</span>
                      </div>
                      <p className="text-[9px] text-slate-400 leading-relaxed">
                        โปรดจำหรือบันทึกข้อมูลนี้เพื่อใช้ในการเข้าสู่ระบบครั้งถัดไป:
                      </p>
                      <div className="mt-1.5 space-y-1 bg-slate-900/50 p-2 rounded-xl border border-slate-700/30 select-all font-mono text-[9px]">
                        <div className="text-slate-300">ชื่อผู้ใช้ (Username): <span className="text-indigo-300 font-bold">{getDisplayUser(user.email)}</span></div>
                        {localStorage.getItem("shiftmaster_auto_password") && localStorage.getItem("shiftmaster_auto_username") === getDisplayUser(user.email) && (
                          <div className="text-slate-300">รหัสผ่าน (Password): <span className="text-emerald-400 font-bold">{localStorage.getItem("shiftmaster_auto_password")}</span></div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Admin mode toggle indicator replaced with static Owner Status badge */}
              <div className="bg-slate-800/80 border border-slate-700/50 rounded-2xl p-4 flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] uppercase tracking-wider font-semibold text-slate-400">สิทธิ์การใช้งาน</span>
                  <span className="px-2.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                    OWNER (FULL)
                  </span>
                </div>
                <p className="text-[10px] text-slate-400 text-left">
                  เข้าถึงทุกฟังก์ชันได้ทันทีโดยไม่ต้องระบุรหัสผ่านซ้ำอีก
                </p>
              </div>

              <button 
                onClick={() => {
                  signOut();
                  setOwnerEmail("");
                  setOwnerPassword("");
                }}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-700 text-slate-400 hover:text-white hover:bg-slate-800 transition text-sm font-medium cursor-pointer"
              >
                ออกจากระบบ
              </button>
            </>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Header */}
        <header className="h-20 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            {/* Mobile Sidebar Toggle Button */}
            <button
              onClick={() => setIsSidebarOpen(true)}
              className="p-2 -ml-2 rounded-xl hover:bg-slate-100 lg:hidden text-slate-600 cursor-pointer transition-colors"
            >
              <Menu className="w-6 h-6" />
            </button>
            <div className="flex flex-col">
              <p className="text-xs text-slate-500 font-semibold uppercase tracking-wider line-clamp-1">{settings.storeName || "ระบบบันทึกเวลาทำงาน"}</p>
              <h2 className="text-xl font-bold text-slate-800">{formatThaiDate(todayStr)}</h2>
            </div>
          </div>
          <div className="flex items-center gap-6">
            {/* Active User Account Display */}
            {user && (
              <div className="flex items-center gap-2.5 bg-slate-50 border border-slate-200/80 rounded-2xl p-1.5 pr-4 select-none">
                {user.photoURL ? (
                  <img 
                    src={user.photoURL} 
                    alt={user.displayName || "User"} 
                    className="w-8 h-8 rounded-xl border border-slate-200/60 shadow-sm select-none pointer-events-none" 
                    referrerPolicy="no-referrer" 
                  />
                ) : (
                  <div className="w-8 h-8 rounded-xl bg-indigo-500 text-white flex items-center justify-center font-bold text-sm">
                    {getDisplayUser(user.email).charAt(0).toUpperCase() || "U"}
                  </div>
                )}
                <div className="flex flex-col text-left min-w-0">
                  <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider leading-none mb-0.5">ผู้ใช้ปัจจุบัน</span>
                  <span className="text-xs font-bold text-slate-700 truncate max-w-[120px] sm:max-w-[180px] leading-tight">
                    {user.displayName || getDisplayUser(user.email)}
                  </span>
                </div>
              </div>
            )}

            <div className="text-right hidden sm:block">
              <p className="text-2xl font-mono font-bold text-slate-800">{wallTime.toLocaleTimeString()}</p>
              <p className="text-[10px] text-slate-400">Current Server Time</p>
            </div>
            <div className="w-10 h-10 rounded-full bg-slate-200 border border-slate-300 flex items-center justify-center text-slate-500 shrink-0">
              <Clock className="w-5 h-5"/>
            </div>
          </div>
        </header>

        {/* Content Area */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-8 flex flex-col gap-6 w-full max-w-7xl mx-auto">



        {/* ======================================= */}
        {/* =       TAB 1: STAMP WORK HOURS       = */}
        {/* ======================================= */}
        {activeTab === "stamp" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            
            {/* Left Hand: Real-Time Wall Clock Station */}
            <div className="lg:col-span-5 flex flex-col h-full">
              
              {/* Grand Clock Card */}
              <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm p-8 text-center relative overflow-hidden flex-1 flex flex-col items-center justify-center min-h-[400px]">
                <div className="absolute top-0 inset-x-0 h-1.5 bg-gradient-to-r from-indigo-500 via-sky-500 to-amber-500"></div>
                
                <span className="text-xs uppercase font-semibold text-slate-400 tracking-widest mb-2 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping"></span>
                  เครื่องบันทึกเวลาประจำร้าน (STAMP CLOCK)
                </span>
                
                {/* Large Clock Display */}
                <span className="text-5xl md:text-6xl lg:text-7xl font-mono font-bold tracking-tight text-slate-900 my-6 select-none drop-shadow-xs">
                  {wallTime.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
                
                {/* Visual date representation */}
                <div className="bg-slate-50 border border-slate-100 rounded-2xl px-6 py-3 mt-2 shadow-xs">
                  <span className="text-md md:text-lg font-bold text-slate-850">
                    {formatThaiDate(todayStr)}
                  </span>
                </div>

                <div className="mt-6 flex gap-1 items-center text-[11px] text-amber-600 bg-amber-50 px-3 py-1.5 rounded-xl border border-amber-100/50">
                  <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                  <span>เกณฑ์เข้างานตรงเวลา: <b>{settings.workStartTime} น.</b> (สายปรับหลังจาก {settings.gracePeriodMinutes} นาที)</span>
                </div>
              </div>
            </div>

            {/* Right Hand: Employee Selector and PIN login station */}
            <div className="lg:col-span-7">
              <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm p-6 flex flex-col h-full min-h-[500px]">
                
                {/* Title & Auto-Refresh Indicator */}
                <div className="mb-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">ขั้นที่ 1: เลือกรายชื่อพนักงานของคุณ</h2>
                    <p className="text-xs text-slate-500">กรุณาเลือกชื่อของท่านเพื่อทำรายการ เข้างาน (Clock In) หรือ ออกงาน (Clock Out)</p>
                  </div>
                  
                  {/* Auto-Refresh Status Indicator */}
                  <div className="flex items-center gap-2 bg-slate-50 border border-slate-200/60 rounded-2xl px-3.5 py-1.5 self-start sm:self-auto shadow-3xs">
                    <span className="relative flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                    </span>
                    <span className="text-[10px] font-semibold text-slate-600 font-mono flex items-center gap-1">
                      <span>ซิงค์สดอัตโนมัติ:</span>
                      <span className="text-indigo-600 font-bold w-6 text-center">{refreshCountdown}s</span>
                    </span>
                    <button 
                      type="button"
                      title="กดเพื่อรีเฟรชข้อมูลทันที"
                      onClick={handleManualRefresh}
                      disabled={isRefreshing}
                      className="p-1 rounded-lg hover:bg-slate-200 text-slate-400 hover:text-slate-700 transition cursor-pointer flex items-center justify-center disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <RotateCw className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin text-indigo-600" : ""}`} />
                    </button>
                  </div>
                </div>



                {/* State: No Employee Selected yet */}
                {!selectedEmpId ? (
                  <div className="flex flex-wrap gap-2.5 flex-grow overflow-y-auto max-h-[450px] pr-2 py-1">
                    {employees.filter(emp => emp.isActive).map((emp) => {
                      // Check if they clocked in today
                      const todayRecord = attendance.find(a => a.employeeId === emp.id && a.date === todayStr);
                      const hasIn = todayRecord?.clockIn;
                      const hasOut = todayRecord?.clockOut;

                      // Determine active status light
                      let statusText = "ยังไม่เข้างาน";
                      let statusColor = "bg-slate-300";
                      let statusBg = "bg-slate-100";
                      let statusTextColor = "text-slate-500";
                      let pulseClass = "";

                      if (hasIn && !hasOut) {
                        statusText = "กำลังทำงาน";
                        statusColor = "bg-emerald-500";
                        statusBg = "bg-emerald-50/80";
                        statusTextColor = "text-emerald-700";
                        pulseClass = "animate-ping";
                      } else if (hasIn && hasOut) {
                        statusText = "เลิกงานแล้ว";
                        statusColor = "bg-blue-500";
                        statusBg = "bg-blue-50";
                        statusTextColor = "text-blue-700";
                      } else {
                        statusText = "ยังไม่ลงเวลา";
                        statusColor = "bg-amber-400";
                        statusBg = "bg-amber-50/50";
                        statusTextColor = "text-amber-700 font-medium";
                        pulseClass = "animate-pulse";
                      }

                      return (
                        <button
                          key={emp.id}
                          className="inline-flex items-center gap-2.5 px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-left transition-all duration-200 hover:border-indigo-500 hover:bg-slate-50/30 hover:shadow-xs hover:-translate-y-0.5 cursor-pointer relative group shrink-0"
                          onClick={() => {
                            setSelectedEmpId(emp.id);
                            setPinInput("");
                            setShowPinError(false);
                          }}
                        >
                          {/* Compact Avatar with Pulse status dot */}
                          <div className="relative shrink-0">
                            {emp.photoUrl ? (
                              <img src={emp.photoUrl} alt={emp.name} className="w-8 h-8 rounded-lg object-cover shadow-inner transition-transform duration-300 group-hover:scale-105" referrerPolicy="no-referrer" />
                            ) : (
                              <div className={`w-8 h-8 rounded-lg text-white font-bold text-xs flex items-center justify-center ${emp.avatarColor} shadow-inner transition-transform duration-300 group-hover:scale-105`}>
                                {emp.name.substring(0, 2)}
                              </div>
                            )}
                            <span className="absolute -bottom-0.5 -right-0.5 flex h-2 w-2">
                              {pulseClass && (
                                <span className={`absolute inline-flex h-full w-full rounded-full opacity-75 ${pulseClass} ${statusColor}`}></span>
                              )}
                              <span className={`relative inline-flex rounded-full h-2 w-2 border border-white ${statusColor}`}></span>
                            </span>
                          </div>

                          <div className="min-w-0">
                            <span className="block font-bold text-slate-800 text-xs tracking-wide group-hover:text-indigo-600 transition-colors">
                              {emp.name}
                            </span>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <span className="text-[9px] font-medium text-slate-400 block tracking-normal">
                                {emp.role}
                              </span>
                              {hasIn && (
                                <span className={`text-[8px] font-mono font-bold px-1 py-0.2 rounded ${hasOut ? "bg-blue-50 text-blue-600" : "bg-emerald-50 text-emerald-600"}`}>
                                  {hasIn.substring(0, 5)} น. {hasOut ? ` - ${hasOut.substring(0, 5)} น.` : ""}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  // State: Employee is Selected -> Keyboard PIN Screen
                  (() => {
                    const activeEmp = employees.find(e => e.id === selectedEmpId)!;
                    const todayRecord = attendance.find(a => a.employeeId === activeEmp.id && a.date === todayStr);

                    return (
                      <div className="flex-grow flex flex-col justify-between">
                        
                        {/* Selector Header Bar */}
                        <div className="flex items-center justify-between bg-slate-50 px-4 py-3 rounded-2xl border border-slate-100 mb-4 animate-slideDown">
                          <div className="flex items-center gap-3">
                            {activeEmp.photoUrl ? (
                              <img src={activeEmp.photoUrl} alt={activeEmp.name} className="w-10 h-10 rounded-xl object-cover shadow-inner" referrerPolicy="no-referrer" />
                            ) : (
                              <div className={`w-10 h-10 rounded-xl text-white font-bold flex items-center justify-center ${activeEmp.avatarColor}`}>
                                {activeEmp.name.substring(0, 2)}
                              </div>
                            )}
                            <div>
                              <h4 className="font-bold text-sm text-slate-900">กำลังเลือก: {activeEmp.name}</h4>
                              <p className="text-[10px] text-slate-500">{activeEmp.role} | PIN เพื่อยืนยันตัวตน</p>
                            </div>
                          </div>
                          <button 
                            className="bg-slate-200 hover:bg-slate-300 text-slate-600 rounded-lg p-1.5 hover:text-slate-900 transition flex items-center gap-1 text-xs font-semibold cursor-pointer"
                            onClick={() => setSelectedEmpId("")}
                          >
                            <X className="w-4 h-4" />
                            <span>กลับไปเลือกชื่อ</span>
                          </button>
                        </div>

                        {/* PIN Code Box */}
                        <div className="flex flex-col items-center justify-center gap-4 py-2">
                          
                          {/* PIN input visualization */}
                          <div className="flex flex-col items-center justify-center text-center w-full">
                            <span className="text-xs uppercase font-semibold text-slate-400 tracking-wider mb-2">ใส่รหัสผ่านพนักงาน</span>
                            <div className="flex gap-3 my-2 justify-center">
                              {[0, 1, 2, 3].map((idx) => (
                                <div 
                                  key={idx} 
                                  className={`w-12 h-14 rounded-2xl border-2 flex items-center justify-center text-2xl font-bold transition-all ${
                                    pinInput.length > idx 
                                      ? "bg-slate-800 border-slate-800 text-white shadow-sm scale-110" 
                                      : "border-slate-300 bg-slate-50"
                                  }`}
                                >
                                  {pinInput.length > idx ? "•" : ""}
                                </div>
                              ))}
                            </div>

                            {showPinError && (
                              <div className="flex items-center gap-1 text-xs text-red-600 bg-red-50 py-1.5 px-3 rounded-lg border border-red-100 mt-2 animate-bounce">
                                <AlertCircle className="w-4 h-4" />
                                <span>รหัส PIN ไม่ถูกต้อง กรุณาลองใหม่</span>
                              </div>
                            )}
                          </div>

                          {/* Visual keypad */}
                          <div className="w-full">
                            <div className="grid grid-cols-3 gap-2 px-4 max-w-[260px] mx-auto">
                              {["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"].map((num) => (
                                <button
                                  key={num}
                                  className={`h-11 rounded-xl text-md font-bold transition active:scale-95 cursor-pointer ${
                                    num === "C"
                                      ? "bg-rose-50 text-rose-600 hover:bg-rose-100"
                                      : num === "⌫"
                                      ? "bg-amber-50 text-amber-600 hover:bg-amber-100"
                                      : "bg-slate-100 text-slate-800 hover:bg-slate-200"
                                  }`}
                                  onClick={() => handlePinKeyPress(num)}
                                >
                                  {num}
                                </button>
                              ))}
                            </div>
                          </div>

                          {/* Info on state status to show if verified */}
                          <div className="mt-2 pt-3 border-t border-slate-100 w-full text-left text-xs text-slate-500 leading-relaxed bg-slate-50 p-3 rounded-2xl max-w-[300px] mx-auto">
                            <span className="font-bold text-slate-700 block mb-1">สถานะวันนี้:</span>
                            <p>
                              {todayRecord?.clockIn 
                                ? `ลงเวลาเข้าแล้วเมื่อ: ${todayRecord.clockIn.substring(0, 5)} น. (สถานะ: ${todayRecord.status === "late" ? "เข้างานสาย" : "ตรงเวลา"})`
                                : "ยังไม่ได้ลงเวลาเข้างานในระบบ"
                              }
                            </p>
                            <p className="mt-1">
                              {todayRecord?.clockOut 
                                ? `ลงเวลาออกแล้วเมื่อ: ${todayRecord.clockOut.substring(0, 5)} น.` 
                                : "ยังไม่มีประวัติเวลาออกงาน"
                              }
                            </p>
                          </div>
                        </div>

                        {/* Stamping core actions - ONLY unlocked when 4 digits typed */}
                        <div className="mt-6 pt-4 border-t border-slate-100 space-y-3">
                          <div className="flex gap-4">
                            <button
                              disabled={pinInput.length !== 4}
                              className={`flex-1 py-5 rounded-2xl flex flex-col items-center justify-center gap-1 shadow-sm transition active:scale-95 text-white font-bold text-lg ${
                                pinInput.length === 4 
                                  ? "bg-indigo-600 hover:bg-indigo-700 shadow-indigo-200 cursor-pointer" 
                                  : "bg-slate-300 text-slate-500 cursor-not-allowed border-transparent"
                              }`}
                              onClick={() => handleStampAction("in")}
                            >
                              <span>Clock In</span>
                            </button>
                            
                            <button
                              disabled={pinInput.length !== 4}
                              className={`flex-1 py-5 rounded-2xl flex flex-col items-center justify-center gap-1 shadow-sm transition active:scale-95 font-bold text-lg ${
                                pinInput.length === 4 
                                  ? "bg-white border-2 border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer" 
                                  : "bg-white border-2 border-slate-100 text-slate-400 cursor-not-allowed"
                              }`}
                              onClick={() => handleStampAction("out")}
                            >
                              <span>Clock Out</span>
                            </button>
                          </div>

                          <button
                            disabled={pinInput.length !== 4}
                            className={`w-full py-4 rounded-xl flex items-center justify-center gap-2 transition active:scale-95 font-bold text-sm ${
                              pinInput.length === 4 
                                ? "bg-slate-800 hover:bg-slate-700 text-white shadow-sm cursor-pointer" 
                                : "bg-slate-100 text-slate-400 cursor-not-allowed"
                            }`}
                            onClick={handleViewEmployeeHistory}
                          >
                            <Calendar className="w-4 h-4" />
                            <span>ดูประวัติการลงเวลาเดือนนี้ (Attendance History)</span>
                          </button>

                          <button
                            disabled={pinInput.length !== 4}
                            className={`w-full py-3.5 rounded-xl flex items-center justify-center gap-2 transition active:scale-95 font-bold text-sm ${
                              pinInput.length === 4 
                                ? "bg-slate-100 hover:bg-slate-200 text-slate-700 shadow-xs cursor-pointer border border-slate-200" 
                                : "bg-slate-50 text-slate-400 cursor-not-allowed border-transparent"
                            }`}
                            onClick={handleOpenChangePinModal}
                          >
                            <KeyRound className="w-4 h-4" />
                            <span>เปลี่ยนรหัสผ่านของฉัน (Change My PIN)</span>
                          </button>
                        </div>

                      </div>
                    );
                  })()
                )}

              </div>
            </div>

          </div>
        )}

        {/* STAMP SUCCESS FEEDBACK MODAL ACTION */}
        {stampSuccessMessage && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-100 text-center relative overflow-hidden animate-scaleUp">
              <div className="absolute top-0 inset-x-0 h-2 bg-emerald-500"></div>
              
              <div className="w-16 h-16 rounded-full bg-emerald-100 text-indigo-600 flex items-center justify-center mx-auto mb-4 border border-indigo-200">
                <CheckCircle2 className="w-10 h-10" />
              </div>

              <h3 className="text-xl font-bold text-slate-900 mb-1">
                {stampSuccessMessage.type === "in" ? "บันทึกเวลาเข้างานสำเร็จ!" : "บันทึกเวลาออกงานสำเร็จ!"}
              </h3>
              <p className="text-sm text-slate-500 mb-4">{settings.storeName || "ระบบบันทึกเวลาทำงาน"}</p>

              <div className="bg-slate-50 rounded-2xl p-4 text-left border border-slate-100/60 mb-5 text-sm space-y-1.5">
                <p>👤 <b>ชื่อพนักงาน:</b> {stampSuccessMessage.employeeName}</p>
                <p>📅 <b>วันที่บันทึก:</b> {formatThaiDate(todayStr)}</p>
                <p>⏰ <b>เวลารายงาน:</b> {stampSuccessMessage.time} น.</p>
                {stampSuccessMessage.type === "in" && (
                  <p>📌 <b>สถานะ:</b> {stampSuccessMessage.status === "late" ? (
                    <span className="text-red-600 font-semibold bg-red-50 px-2 py-0.5 rounded">สาย ({stampSuccessMessage.lateMin} นาที)</span>
                  ) : (
                    <span className="text-emerald-700 font-semibold bg-emerald-50 px-2 py-0.5 rounded">ตรงเวลาปกติ (On-Time)</span>
                  )}</p>
                )}
                {stampSuccessMessage.notes && (
                  <p className="border-t border-slate-200/50 pt-2 mt-2 text-xs text-slate-600">⏱️ {stampSuccessMessage.notes}</p>
                )}
              </div>

              <button
                className="w-full bg-slate-900 hover:bg-slate-800 text-white py-3 rounded-xl font-bold text-sm transition"
                onClick={() => setStampSuccessMessage(null)}
              >
                เสร็จสิ้น / ยืนยันปิดหน้าต่าง (OK)
              </button>
            </div>
          </div>
        )}

        {/* CUSTOM DELETE EMPLOYEE CONFIRMATION MODAL */}
        {employeeToDelete && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-100 text-center relative overflow-hidden animate-scaleUp">
              <div className="absolute top-0 inset-x-0 h-1.5 bg-rose-500"></div>
              
              <div className="w-16 h-16 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto mb-4 border border-rose-200">
                <Trash2 className="w-8 h-8" />
              </div>

              <h3 className="text-xl font-bold text-slate-900 mb-2">
                ยืนยันการลบพนักงาน?
              </h3>
              <p className="text-sm text-slate-500 mb-6">
                คุณต้องการลบพนักงาน <span className="font-bold text-slate-800">"{employeeToDelete.name}"</span> ออกจากระบบอย่างถาวรใช่หรือไม่? การดำเนินการนี้ไม่สามารถย้อนคืนได้
              </p>

              <div className="flex gap-3">
                <button
                  type="button"
                  className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 py-3 rounded-xl font-bold text-sm transition cursor-pointer"
                  onClick={() => setEmployeeToDelete(null)}
                >
                  ยกเลิก (Cancel)
                </button>
                <button
                  type="button"
                  className="flex-1 bg-rose-600 hover:bg-rose-700 text-white py-3 rounded-xl font-bold text-sm transition cursor-pointer"
                  onClick={handleConfirmDeleteEmployee}
                >
                  ยืนยันลบพนักงาน
                </button>
              </div>
            </div>
          </div>
        )}

        {/* GPS SCANNING LOADING OVERLAY */}
        {gpsChecking && (
          <div className="fixed inset-0 bg-black/70 backdrop-blur-md flex flex-col items-center justify-center z-[100] p-4 text-center">
            <div className="bg-slate-900 text-white rounded-3xl p-8 max-w-sm w-full border border-slate-800 shadow-2xl flex flex-col items-center animate-scaleUp">
              <div className="relative w-20 h-20 flex items-center justify-center mb-6">
                <span className="absolute animate-ping inline-flex h-full w-full rounded-full bg-indigo-500 opacity-30"></span>
                <span className="absolute animate-pulse inline-flex h-16 w-16 rounded-full bg-indigo-600/50 opacity-55"></span>
                <div className="relative w-14 h-14 rounded-full bg-indigo-600 flex items-center justify-center border border-indigo-400">
                  <Navigation className="w-7 h-7 text-white animate-spin" />
                </div>
              </div>
              <h3 className="text-lg font-bold text-slate-100 mb-2">กำลังดึงและตรวจสอบพิกัด GPS...</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                ระบบรักษาความปลอดภัยกำลังค้นหาตำแหน่งพิกัดของท่าน เพื่อตรวจสอบความถูกต้องกับแผนผังพิกัดร้านค้า กรุณารอสักครู่...
              </p>
            </div>
          </div>
        )}

        {/* GPS ERROR / OUTSIDE RANGE RESTRICTION MODAL */}
        {gpsErrorModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[100] p-4">
            <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-100 text-center relative overflow-hidden animate-scaleUp">
              <div className="absolute top-0 inset-x-0 h-1.5 bg-amber-500"></div>
              
              <div className="w-16 h-16 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center mx-auto mb-4 border border-amber-200">
                <MapPin className="w-8 h-8 animate-bounce" />
              </div>

              <h3 className="text-lg font-bold text-slate-900 mb-2">
                {gpsErrorModal.title}
              </h3>
              
              <p className="text-xs text-slate-500 mb-4 px-2 leading-relaxed">
                {gpsErrorModal.message}
              </p>

              {gpsErrorModal.distance !== undefined && gpsErrorModal.requiredRadius !== undefined && (
                <div className="bg-slate-50 rounded-2xl p-4 text-left border border-slate-100 mb-6 text-xs space-y-2">
                  <div className="flex justify-between items-center border-b border-slate-100 pb-1.5">
                    <span className="text-slate-500">📍 ระยะห่างอนุญาต (สูงสุด):</span>
                    <span className="font-bold text-slate-800">{gpsErrorModal.requiredRadius} เมตร</span>
                  </div>
                  <div className="flex justify-between items-center text-rose-600 font-semibold">
                    <span>🏃 ระยะห่างจริงของคุณขณะนี้:</span>
                    <span className="font-bold text-sm bg-rose-50 px-2 py-0.5 rounded border border-rose-100">{gpsErrorModal.distance} เมตร</span>
                  </div>
                  <p className="text-[10px] text-slate-400 pt-1 leading-relaxed text-center block">
                    * กรุณาเดินทางเข้ามาอยู่ในรัศมีของร้านค้าระยะ {gpsErrorModal.requiredRadius} เมตร เพื่อทำการลงเวลางาน
                  </p>
                </div>
              )}

              <button
                type="button"
                className="w-full bg-slate-900 hover:bg-slate-800 text-white py-3 rounded-xl font-bold text-xs transition cursor-pointer"
                onClick={() => setGpsErrorModal(null)}
              >
                รับทราบและตกลง (OK)
              </button>
            </div>
          </div>
        )}

        {/* MOBILE APP HOME SCREEN INSTALLATION GUIDE MODAL */}
        {showInstallGuideModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[110] p-4">
            <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-100 relative overflow-hidden animate-scaleUp">
              <div className="absolute top-0 inset-x-0 h-1.5 bg-gradient-to-r from-indigo-500 via-sky-500 to-indigo-600"></div>
              
              {/* Header */}
              <div className="flex justify-between items-center mb-4">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                    <Smartphone className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-900 text-sm">วิธีติดตั้งแอปบนหน้าจอมือถือ</h3>
                    <p className="text-[10px] text-slate-500">เพิ่มไอคอนลงบนหน้าจอโฮมเพื่อเข้าใช้งานง่ายเหมือนแอปทั่วไป</p>
                  </div>
                </div>
                <button 
                  onClick={() => setShowInstallGuideModal(false)}
                  className="p-1 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 cursor-pointer transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* OS Tabs */}
              <div className="flex gap-2 p-1 bg-slate-100 rounded-xl mb-5">
                <button
                  type="button"
                  onClick={() => setInstallGuideTab("ios")}
                  className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                    installGuideTab === "ios" 
                      ? "bg-white text-indigo-600 shadow-xs" 
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <span>🍎 iOS (iPhone / iPad)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInstallGuideTab("android")}
                  className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                    installGuideTab === "android" 
                      ? "bg-white text-indigo-600 shadow-xs" 
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <span>🤖 Android / อื่นๆ</span>
                </button>
              </div>

              {/* Instructions Content */}
              {installGuideTab === "ios" ? (
                <div className="space-y-4">
                  <div className="text-xs text-slate-500 leading-relaxed text-center bg-indigo-50/50 border border-indigo-100/30 p-2.5 rounded-xl">
                    กรุณาเปิดลิงก์นี้ด้วยเบราว์เซอร์ <b>Safari</b> บนเครื่อง iPhone/iPad ของท่าน เพื่อติดตั้งแอป
                  </div>
                  
                  <div className="space-y-3">
                    <div className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">1</div>
                      <p className="text-xs text-slate-700">
                        เปิดเว็บหน้านี้ใน <b>Safari</b> จากนั้นกดปุ่ม <b>แชร์ (Share)</b> <span className="inline-flex bg-slate-100 border p-1 rounded-md text-slate-800"><Share2 className="w-3.5 h-3.5" /></span> ที่แถบด้านล่างจอ
                      </p>
                    </div>

                    <div className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">2</div>
                      <p className="text-xs text-slate-700">
                        เลื่อนเมนูคำสั่งลงมาด้านล่าง แล้วเลือก <b>"เพิ่มไปยังหน้าจอโฮม" (Add to Home Screen)</b> ➕
                      </p>
                    </div>

                    <div className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">3</div>
                      <p className="text-xs text-slate-700">
                        ตั้งชื่อไอคอนตามต้องการ (เช่น <b>"ลงเวลาพนักงาน"</b>) จากนั้นกดปุ่ม <b>"เพิ่ม" (Add)</b> ที่มุมบนขวา
                      </p>
                    </div>
                  </div>

                  <div className="border-t border-slate-105 pt-3.5 mt-2">
                    <div className="bg-emerald-50 text-emerald-700 p-3 rounded-2xl text-[11px] leading-relaxed flex items-center gap-2">
                      <span>✨</span>
                      <span><b>เสร็จเรียบร้อย!</b> แอปจะแสดงเป็นไอคอนบนหน้าจอมือถือ กดเข้าทำงานได้สะดวกรวดเร็วโดยไม่ต้องเปิดผ่านเบราว์เซอร์อีกต่อไป</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="text-xs text-slate-500 leading-relaxed text-center bg-indigo-50/50 border border-indigo-100/30 p-2.5 rounded-xl">
                    กรุณาเปิดลิงก์นี้ด้วยเบราว์เซอร์ <b>Google Chrome</b> บนโทรศัพท์ระบบ Android เพื่อติดตั้งแอป
                  </div>

                  <div className="space-y-3">
                    <div className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">1</div>
                      <p className="text-xs text-slate-700">
                        เปิดเว็บนี้ใน <b>Chrome</b> จากนั้นแตะปุ่ม <b>เมนูสามจุด (⋮)</b> ที่มุมบนขวาของหน้าจอ
                      </p>
                    </div>

                    <div className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">2</div>
                      <p className="text-xs text-slate-700">
                        เลือกเมนู <b>"เพิ่มลงในหน้าจอหลัก" (Add to Home Screen)</b> หรือ <b>"ติดตั้งแอป" (Install App)</b>
                      </p>
                    </div>

                    <div className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">3</div>
                      <p className="text-xs text-slate-700">
                        แตะปุ่ม <b>"เพิ่ม" (Add)</b> หรือ <b>"ติดตั้ง" (Install)</b> เพื่อยืนยันการเพิ่มไอคอนลงจอหลัก
                      </p>
                    </div>
                  </div>

                  <div className="border-t border-slate-105 pt-3.5 mt-2">
                    <div className="bg-emerald-50 text-emerald-700 p-3 rounded-2xl text-[11px] leading-relaxed flex items-center gap-2">
                      <span>✨</span>
                      <span><b>เสร็จเรียบร้อย!</b> ไอคอนแอปจะไปปรากฏบนหน้าจอหลักของคุณทันที สามารถกดลงชื่อและบันทึกเวลาทำงานได้ทันที</span>
                    </div>
                  </div>
                </div>
              )}

              {/* Close button */}
              <div className="mt-6">
                <button
                  type="button"
                  onClick={() => setShowInstallGuideModal(false)}
                  className="w-full bg-slate-900 hover:bg-slate-800 text-white py-3 rounded-xl font-bold text-xs transition cursor-pointer"
                >
                  ปิดหน้าต่างนี้ (Close)
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ======================================= */}
        {/* =     TAB 2: EMPLOYEE MANAGEMENT     = */}
        {/* ======================================= */}
        {activeTab === "employees" && (
          <div>
            {/* Header + Action buttons */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6">
              <div>
                <h2 className="text-lg font-bold text-slate-900">ระบบบริหารพนักงานและอัตราจ้าง</h2>
                <p className="text-xs text-slate-500">เพิ่ม ลบ หรือแก้ไขพนักงานของร้าน กำหนดตารางเงินเดือนและรหัสลงเวลา</p>
              </div>
              <button
                className="w-full md:w-auto bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold px-4 py-2.5 rounded-xl shadow-xs flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer"
                onClick={() => {
                  resetEmpForm();
                  setShowAddEmpModal(true);
                }}
              >
                <Plus className="w-5 h-5" />
                <span>เพิ่มพนักงานใหม่ (Hiring)</span>
              </button>
            </div>

            {/* Employee Cards Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {employees.map((emp) => (
                <div 
                  key={emp.id} 
                  className={`bg-white rounded-3xl border border-slate-200/80 shadow-xs overflow-hidden flex flex-col justify-between transition-all hover:shadow-md ${
                    !emp.isActive ? "opacity-60 grayscale border-zinc-200 line-through" : ""
                  }`}
                >
                  <div className="p-6">
                    {/* Header line of card */}
                    <div className="flex items-start justify-between">
                      <div className="flex items-center gap-3">
                        {emp.photoUrl ? (
                          <img src={emp.photoUrl} alt={emp.name} className="w-12 h-12 rounded-xl object-cover shadow-inner" referrerPolicy="no-referrer" />
                        ) : (
                          <div className={`w-12 h-12 rounded-xl text-white font-bold text-md flex items-center justify-center ${emp.avatarColor} shadow-inner`}>
                            {emp.name.substring(0, 2)}
                          </div>
                        )}
                        <div>
                          <h3 className="font-bold text-slate-900 text-md">{emp.name}</h3>
                          <p className="text-xs text-slate-500 font-semibold">{emp.role}</p>
                        </div>
                      </div>
                      <span className={`text-[10px] uppercase font-bold tracking-wider px-2.5 py-1 rounded-full ${
                        !emp.isActive 
                          ? "bg-slate-100 text-slate-400" 
                          : emp.salaryType === "monthly" 
                            ? "bg-violet-50 text-violet-700 border border-violet-100" 
                            : "bg-emerald-50 text-emerald-700 border border-indigo-100"
                      }`}>
                        {emp.salaryType === "monthly" ? "รายเดือน" : "รายวัน"}
                      </span>
                    </div>

                    {/* Breakdown Parameters list */}
                    <div className="mt-4 pt-4 border-t border-slate-100 space-y-2 text-xs">
                      <div className="flex justify-between">
                        <span className="text-slate-500">💳 อัตราจ้างพื้นฐาน:</span>
                        <span className="font-bold text-slate-900">
                          {emp.baseSalary.toLocaleString()} บาท {emp.salaryType === "monthly" ? "/ เดือน" : "/ วัน"}
                        </span>
                      </div>
                      {settings.enableOT !== false && (
                        <div className="flex justify-between">
                          <span className="text-slate-500">⏱️ อัตราโอทีปัดเศษ:</span>
                          <span className="font-bold text-slate-900">{emp.otRatePerHour} บาท / ชั่วโมง</span>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span className="text-slate-500">🛑 ค่าปรับเข้างานสาย:</span>
                        <span className="font-bold text-red-600">{emp.lateDeductionPerMinute} บาท / นาที</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">❌ หักขาดงาน (Absent):</span>
                        <span className="font-bold text-amber-700">{emp.absentDeductionPerDay} บาท / วัน</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-slate-500">📅 ตารางวันที่ต้องมาทำงาน:</span>
                        <div className="flex gap-0.5">
                          {[1, 2, 3, 4, 5, 6, 0].map((day) => {
                            const works = emp.workDays.includes(day);
                            return (
                              <span 
                                key={day} 
                                className={`w-5 h-5 rounded-md flex items-center justify-center text-[9px] font-bold ${
                                  works 
                                    ? "bg-slate-800 text-white border border-slate-700" 
                                    : "bg-slate-100 text-slate-400"
                                }`}
                              >
                                {getThaiShortWeekday(day).substring(0, 1)}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* ยอดวันลาประจำปี (Annual Leaves) */}
                    {(() => {
                      const currentYearStr = new Date().getFullYear().toString();
                      const empYearLogs = attendance.filter(log => log.employeeId === emp.id && log.date.startsWith(currentYearStr));
                      
                      const sickUsed = empYearLogs.filter(log => log.status === "sick_leave").length;
                      const personalUsed = empYearLogs.filter(log => log.status === "personal_leave").length;
                      const vacationUsed = empYearLogs.filter(log => log.status === "vacation_leave").length;
                      
                      const sickMax = settings.maxSickLeavePerYear ?? 30;
                      const personalMax = settings.maxPersonalLeavePerYear ?? 6;
                      const vacationMax = settings.maxVacationLeavePerYear ?? 6;
                      
                      const sickLeft = Math.max(0, sickMax - sickUsed);
                      const personalLeft = Math.max(0, personalMax - personalUsed);
                      const vacationLeft = Math.max(0, vacationMax - vacationUsed);

                      return (
                        <div className="mt-4 pt-4 border-t border-slate-100 space-y-2 text-left">
                          <span className="text-[10px] uppercase tracking-wider font-bold text-slate-500 block">📊 สถิติวันลาปีนี้ ({new Date().getFullYear() + 543}):</span>
                          <div className="grid grid-cols-3 gap-1.5 text-center">
                            <div className="bg-blue-50/40 border border-blue-100/60 rounded-xl p-1.5">
                              <div className="text-[9px] font-bold text-blue-800">🤒 ป่วย</div>
                              <div className="text-xs font-bold text-blue-600 mt-0.5">{sickUsed} / {sickMax}</div>
                              <div className="text-[8px] text-blue-500 font-medium">เหลือ {sickLeft}</div>
                            </div>
                            <div className="bg-indigo-50/40 border border-indigo-100/60 rounded-xl p-1.5">
                              <div className="text-[9px] font-bold text-indigo-800">💼 กิจ</div>
                              <div className="text-xs font-bold text-indigo-600 mt-0.5">{personalUsed} / {personalMax}</div>
                              <div className="text-[8px] text-indigo-500 font-medium">เหลือ {personalLeft}</div>
                            </div>
                            <div className="bg-teal-50/40 border border-teal-100/60 rounded-xl p-1.5">
                              <div className="text-[9px] font-bold text-teal-800">🌴 พักร้อน</div>
                              <div className="text-xs font-bold text-teal-600 mt-0.5">{vacationUsed} / {vacationMax}</div>
                              <div className="text-[8px] text-teal-500 font-medium">เหลือ {vacationLeft}</div>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Start Date, Tenure, and Expandable Attendance History */}
                    <div className="mt-4 pt-4 border-t border-slate-100 space-y-3">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-500">📅 วันเริ่มทำงานวันแรก:</span>
                        <span className="font-semibold text-slate-900 bg-slate-100 px-2 py-0.5 rounded-md font-mono text-[10px]">
                          {emp.startDate || getRealLocalDateString(new Date(emp.createdAt))}
                        </span>
                      </div>
                      <div className="flex justify-between items-center text-xs">
                        <span className="text-slate-500">⏳ อายุการทำงาน:</span>
                        <span className="font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md text-[10px]">
                          {(() => {
                            const dateVal = emp.startDate || getRealLocalDateString(new Date(emp.createdAt));
                            const tenure = calculateTenure(dateVal);
                            return tenure.text;
                          })()}
                        </span>
                      </div>

                      <div className="pt-1">
                        {(() => {
                          const empLogs = attendance
                            .filter(log => log.employeeId === emp.id)
                            .sort((a, b) => b.date.localeCompare(a.date));
                          const isExpanded = expandedHistoryEmpId === emp.id;

                          return (
                            <div className="space-y-2">
                              <button
                                type="button"
                                onClick={() => setExpandedHistoryEmpId(isExpanded ? null : emp.id)}
                                className="w-full flex items-center justify-between text-[11px] font-bold text-indigo-600 hover:text-indigo-800 bg-indigo-50/50 hover:bg-indigo-50 px-2.5 py-1.5 rounded-lg transition cursor-pointer"
                              >
                                <span className="flex items-center gap-1.5">
                                  📋 {isExpanded ? "ซ่อนประวัติลงเวลา" : "ดูประวัติการมาทำงาน"}
                                </span>
                                <span className="bg-indigo-100 text-indigo-800 text-[9px] px-1.5 py-0.5 rounded-full font-bold">
                                  {empLogs.length} รายการ
                                </span>
                              </button>

                              {isExpanded && (
                                <div className="bg-slate-50 border border-slate-100 rounded-xl p-2.5 max-h-44 overflow-y-auto space-y-1.5 text-left animate-fadeIn">
                                  {empLogs.length === 0 ? (
                                    <p className="text-[10px] text-slate-400 text-center py-2 font-medium">ไม่มีประวัติการลงเวลาในระบบ</p>
                                  ) : (
                                    empLogs.slice(0, 15).map(log => {
                                      let badgeColor = "bg-slate-100 text-slate-600";
                                      let statusThai = "เข้างานปกติ";
                                      if (log.status === "late") {
                                        badgeColor = "bg-rose-50 text-rose-600 border border-rose-100/60";
                                        statusThai = `สาย ${log.lateMinutes} นาที`;
                                      } else if (log.status === "absent") {
                                        badgeColor = "bg-amber-50 text-amber-700 border border-amber-100/60";
                                        statusThai = "ขาดงาน";
                                      } else if (log.status === "half_day") {
                                        badgeColor = "bg-orange-50 text-orange-600 border border-orange-100/60";
                                        statusThai = "ครึ่งวัน";
                                      } else if (log.status === "rest_day") {
                                        badgeColor = "bg-slate-100 text-slate-500";
                                        statusThai = "วันหยุดประจำสัปดาห์";
                                      } else if (log.status === "sick_leave") {
                                        badgeColor = "bg-blue-50 text-blue-600 border border-blue-100/60";
                                        statusThai = "ลาป่วย";
                                      } else if (log.status === "personal_leave") {
                                        badgeColor = "bg-indigo-50 text-indigo-600 border border-indigo-100/60";
                                        statusThai = "ลากิจ";
                                      } else if (log.status === "vacation_leave") {
                                        badgeColor = "bg-teal-50 text-teal-600 border border-teal-100/60";
                                        statusThai = "ลาพักร้อน";
                                      }

                                      return (
                                        <div key={log.id} className="flex items-center justify-between py-1 border-b border-slate-100/60 last:border-0 text-[10px]">
                                          <div className="flex flex-col">
                                            <span className="font-bold text-slate-700">{log.date}</span>
                                            <span className="text-slate-400 font-mono text-[9px]">
                                              {log.clockIn ? `IN: ${log.clockIn.substring(0, 5)}` : "IN: -"} | {log.clockOut ? `OUT: ${log.clockOut.substring(0, 5)}` : "OUT: -"}
                                            </span>
                                          </div>
                                          <span className={`px-1.5 py-0.5 rounded-md font-semibold text-[9px] shrink-0 ${badgeColor}`}>
                                            {statusThai}
                                          </span>
                                        </div>
                                      );
                                    })
                                  )}
                                  {empLogs.length > 15 && (
                                    <p className="text-[9px] text-slate-400 text-center pt-1">* แสดงเฉพาะ 15 รายการล่าสุด</p>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                  </div>

                  {/* Card Bottom Panel / Pin displays and control managers */}
                  <div className="bg-slate-50 px-6 py-4 border-t border-slate-100 flex items-center justify-between">
                    
                    {/* Secure PIN toggle visualization */}
                    <div className="flex items-center gap-1.5 bg-white border border-slate-200/60 px-2.5 py-1.5 rounded-lg text-xs">
                      <Lock className="w-3.5 h-3.5 text-zinc-400" />
                      <span className="text-slate-400">PIN:</span>
                      <button
                        className="font-mono font-bold tracking-widest text-slate-700 hover:text-slate-900 transition"
                        onClick={() => setShowPinForEmployeeList(prev => ({ ...prev, [emp.id]: !prev[emp.id] }))}
                      >
                        {showPinForEmployeeList[emp.id] ? emp.pin : "•••• (เปิด)"}
                      </button>
                    </div>

                    {/* Action Triggers */}
                    <div className="flex gap-2">
                      {emp.isActive ? (
                        <>
                          <button
                            type="button"
                            className="bg-white border border-slate-200/80 hover:border-sky-300 text-neutral-700 hover:text-sky-700 rounded-lg p-2 transition hover:shadow-xs cursor-pointer"
                            title="แก้ไขพนักงาน"
                            onClick={() => handleOpenEditModal(emp)}
                          >
                            <Edit className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            className="bg-white border border-slate-200/80 hover:border-rose-300 text-neutral-700 hover:text-rose-600 rounded-lg p-2 transition hover:shadow-xs cursor-pointer"
                            title="ลบพนักงาน / ปิดการใช้งาน"
                            onClick={() => handleDeleteEmployee(emp.id, emp.name)}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      ) : (
                        <button
                          className="bg-white border border-slate-200/80 hover:border-indigo-300 hover:bg-emerald-50 text-emerald-700 text-xs font-semibold px-2.5 py-1.5 rounded-lg transition"
                          onClick={() => handleRestoreEmployee(emp.id)}
                        >
                          เปิดการใช้งานใหม่
                        </button>
                      )}
                    </div>

                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ADD EMPLOYEE MODAL DIALOG */}
        {showAddEmpModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl border border-slate-100 relative overflow-hidden animate-scaleUp">
              <div className="absolute top-0 inset-x-0 h-1.5 bg-gradient-to-r from-indigo-500 to-sky-500"></div>

              <div className="flex justify-between items-center mb-4">
                <h3 className="text-md font-bold text-slate-900">เพิ่มผู้ประสานงาน / พนักงานใหม่</h3>
                <h4 className="text-[10px] bg-slate-100 px-2 py-0.5 rounded text-slate-400">NEW ENROLLMENT</h4>
              </div>

              <form onSubmit={handleAddEmployee} className="space-y-4">
                
                {/* Profile Photo Upload Section */}
                <div className="flex flex-col sm:flex-row items-center gap-4 bg-slate-50 p-3 rounded-2xl border border-slate-100">
                  <div className="relative group w-20 h-20 rounded-full overflow-hidden border-2 border-indigo-200 bg-white flex items-center justify-center shrink-0 shadow-sm">
                    {empFormPhotoUrl ? (
                      <img src={empFormPhotoUrl} alt="Employee Preview" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                    ) : (
                      <div className="text-slate-400 flex flex-col items-center">
                        <span className="text-2xl">👤</span>
                      </div>
                    )}
                    <label className="absolute inset-0 bg-black/40 text-white text-[10px] font-bold flex items-center justify-center opacity-0 group-hover:opacity-100 transition cursor-pointer">
                      อัพโหลด
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const reader = new FileReader();
                          reader.onload = (event) => {
                            const img = new Image();
                            img.onload = () => {
                              const canvas = document.createElement("canvas");
                              const size = 150;
                              canvas.width = size;
                              canvas.height = size;
                              const ctx = canvas.getContext("2d");
                              if (ctx) {
                                const minDim = Math.min(img.width, img.height);
                                const sx = (img.width - minDim) / 2;
                                const sy = (img.height - minDim) / 2;
                                ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);
                                const compressedBase64 = canvas.toDataURL("image/jpeg", 0.7);
                                setEmpFormPhotoUrl(compressedBase64);
                              }
                            };
                            img.src = event.target?.result as string;
                          };
                          reader.readAsDataURL(file);
                        }}
                      />
                    </label>
                  </div>
                  <div className="flex-1 text-center sm:text-left">
                    <div className="text-xs font-bold text-slate-700">รูปถ่ายพนักงาน (Employee Photo)</div>
                    <div className="text-[10px] text-slate-400 mt-0.5">ใช้อัปโหลดรูปภาพใบหน้าเพื่อใช้สำหรับหน้าลงเวลาและหน้าสรุป</div>
                    <div className="flex flex-wrap gap-2 mt-2 justify-center sm:justify-start">
                      <label className="bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-bold px-3 py-1.5 rounded-lg transition cursor-pointer">
                        เลือกรูปภาพ
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const reader = new FileReader();
                            reader.onload = (event) => {
                              const img = new Image();
                              img.onload = () => {
                                const canvas = document.createElement("canvas");
                                const size = 150;
                                canvas.width = size;
                                canvas.height = size;
                                const ctx = canvas.getContext("2d");
                                if (ctx) {
                                  const minDim = Math.min(img.width, img.height);
                                  const sx = (img.width - minDim) / 2;
                                  const sy = (img.height - minDim) / 2;
                                  ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);
                                  const compressedBase64 = canvas.toDataURL("image/jpeg", 0.7);
                                  setEmpFormPhotoUrl(compressedBase64);
                                }
                              };
                              img.src = event.target?.result as string;
                            };
                            reader.readAsDataURL(file);
                          }}
                        />
                      </label>
                      {empFormPhotoUrl && (
                        <button
                          type="button"
                          onClick={() => setEmpFormPhotoUrl("")}
                          className="bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 text-[10px] font-bold px-3 py-1.5 rounded-lg transition cursor-pointer"
                        >
                          ลบรูปออก
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Visual Fields groups */}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">ชื่อ-นามสกุลพนักงาน *</label>
                    <input 
                      type="text" 
                      required
                      placeholder="เช่น สมชาย มีความรู้สึก"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-indigo-500"
                      value={empFormName}
                      onChange={(e) => setEmpFormName(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">ตำแหน่งในร้าน *</label>
                    <input 
                      type="text" 
                      required
                      placeholder="เช่น แคชเชียร์, จัดสต็อก"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-indigo-500"
                      value={empFormRole}
                      onChange={(e) => setEmpFormRole(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">ประเภทค่าจ้าง *</label>
                    <select
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-indigo-500 bg-white"
                      value={empFormSalaryType}
                      onChange={(e) => setEmpFormSalaryType(e.target.value as SalaryType)}
                    >
                      <option value="monthly">รายเดือนคงที่ (Monthly)</option>
                      <option value="daily">รายวัน (Daily)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">วันที่เริ่มงาน / วันแรกที่เข้ามา *</label>
                    <input 
                      type="date" 
                      required
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-indigo-500"
                      value={empFormStartDate}
                      onChange={(e) => setEmpFormStartDate(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">รหัส PIN ลงเวลา (เลข 4 หลักเท่านั้น) *</label>
                    <input 
                      type="text" 
                      required
                      maxLength={4}
                      minLength={4}
                      placeholder="เช่น 1234"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-indigo-500 font-mono tracking-widest"
                      value={empFormPin}
                      onChange={(e) => setEmpFormPin(e.target.value.replace(/[^0-9]/g, ""))}
                    />
                  </div>
                </div>

                {/* Sub grid for Rates */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 bg-slate-50 p-4 rounded-2xl border border-slate-100">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      {empFormSalaryType === "monthly" ? "อัตราเดือนฐาน (บาท)" : "อัตราจ้างรายวัน (บาท)"}
                    </label>
                    <input 
                      type="number"
                      required
                      min={0}
                      className="w-full border border-slate-300 rounded-lg px-2 text-center py-1.5 text-xs focus:outline-none focus:border-indigo-500 bg-white"
                      value={empFormBaseSalary}
                      onChange={(e) => setEmpFormBaseSalary(Number(e.target.value))}
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      ค่าโอที (บาท / ชม.) {settings.enableOT === false && <span className="text-red-500">(ปิดใช้งาน)</span>}
                    </label>
                    <input 
                      type="number"
                      required
                      min={0}
                      disabled={settings.enableOT === false}
                      className={`w-full border border-slate-300 rounded-lg px-2 text-center py-1.5 text-xs focus:outline-none focus:border-indigo-500 ${settings.enableOT === false ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'bg-white'}`}
                      value={settings.enableOT === false ? 0 : empFormOtRate}
                      onChange={(e) => setEmpFormOtRate(Number(e.target.value))}
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">หักสาย (บาท / นาที)</label>
                    <input 
                      type="number"
                      required
                      min={0}
                      className="w-full border border-slate-300 rounded-lg px-2 text-center py-1.5 text-xs focus:outline-none focus:border-indigo-500 bg-white"
                      value={empFormLateDeduction}
                      onChange={(e) => setEmpFormLateDeduction(Number(e.target.value))}
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">หักขาดงาน (บาท / วัน)</label>
                    <input 
                      type="number"
                      required
                      min={0}
                      className="w-full border border-slate-300 rounded-lg px-2 text-center py-1.5 text-xs focus:outline-none focus:border-indigo-500 bg-white"
                      value={empFormAbsentDeduction}
                      onChange={(e) => setEmpFormAbsentDeduction(Number(e.target.value))}
                    />
                  </div>
                </div>

                {/* Scheduled Days Selector */}
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-2">ตารางทำงานประจำ (ติ๊กวันที่พนักงานต้องเข้าเพื่อคำนวณขาดงานอัตโนมัติ)</label>
                  <div className="flex gap-2">
                    {[1, 2, 3, 4, 5, 6, 0].map((day) => {
                      const selected = empFormWorkDays.includes(day);
                      return (
                        <button
                          type="button"
                          key={day}
                          className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition ${
                            selected 
                              ? "bg-slate-800 text-white shadow-xs" 
                              : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                          }`}
                          onClick={() => toggleDayInForm(day)}
                        >
                          {getThaiShortWeekday(day)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Submits buttons */}
                <div className="flex gap-3 justify-end pt-4 border-t border-slate-100">
                  <button
                    type="button"
                    className="border border-slate-300 hover:bg-slate-50 text-neutral-700 px-4 py-2 rounded-xl text-sm transition"
                    onClick={() => setShowAddEmpModal(false)}
                  >
                    ยกเลิก / ปิด
                  </button>
                  <button
                    type="submit"
                    className="bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2 rounded-xl text-sm font-bold shadow-xs transition"
                  >
                    บันทึกจ้างพนักงาน
                  </button>
                </div>

              </form>
            </div>
          </div>
        )}

        {/* EDIT EMPLOYEE MODAL DIALOG */}
        {showEditEmpModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl border border-slate-100 relative overflow-hidden animate-scaleUp">
              <div className="absolute top-0 inset-x-0 h-1.5 bg-sky-500"></div>

              <div className="flex justify-between items-center mb-4">
                <h3 className="text-md font-bold text-slate-900">แก้ไขข้อมูลพนักงาน</h3>
                <h4 className="text-[10px] bg-sky-100 px-2 py-0.5 rounded text-sky-600">UPDATE LOGS</h4>
              </div>

              <form onSubmit={handleSaveEditEmployee} className="space-y-4">
                
                {/* Profile Photo Upload Section */}
                <div className="flex flex-col sm:flex-row items-center gap-4 bg-slate-50 p-3 rounded-2xl border border-slate-100">
                  <div className="relative group w-20 h-20 rounded-full overflow-hidden border-2 border-sky-200 bg-white flex items-center justify-center shrink-0 shadow-sm">
                    {empFormPhotoUrl ? (
                      <img src={empFormPhotoUrl} alt="Employee Preview" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                    ) : (
                      <div className="text-slate-400 flex flex-col items-center">
                        <span className="text-2xl">👤</span>
                      </div>
                    )}
                    <label className="absolute inset-0 bg-black/40 text-white text-[10px] font-bold flex items-center justify-center opacity-0 group-hover:opacity-100 transition cursor-pointer">
                      อัพโหลด
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const reader = new FileReader();
                          reader.onload = (event) => {
                            const img = new Image();
                            img.onload = () => {
                              const canvas = document.createElement("canvas");
                              const size = 150;
                              canvas.width = size;
                              canvas.height = size;
                              const ctx = canvas.getContext("2d");
                              if (ctx) {
                                const minDim = Math.min(img.width, img.height);
                                const sx = (img.width - minDim) / 2;
                                const sy = (img.height - minDim) / 2;
                                ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);
                                const compressedBase64 = canvas.toDataURL("image/jpeg", 0.7);
                                setEmpFormPhotoUrl(compressedBase64);
                              }
                            };
                            img.src = event.target?.result as string;
                          };
                          reader.readAsDataURL(file);
                        }}
                      />
                    </label>
                  </div>
                  <div className="flex-1 text-center sm:text-left">
                    <div className="text-xs font-bold text-slate-700">รูปถ่ายพนักงาน (Employee Photo)</div>
                    <div className="text-[10px] text-slate-400 mt-0.5">ใช้อัปโหลดรูปภาพใบหน้าเพื่อใช้สำหรับหน้าลงเวลาและหน้าสรุป</div>
                    <div className="flex flex-wrap gap-2 mt-2 justify-center sm:justify-start">
                      <label className="bg-sky-600 hover:bg-sky-700 text-white text-[10px] font-bold px-3 py-1.5 rounded-lg transition cursor-pointer">
                        เลือกรูปภาพ
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const reader = new FileReader();
                            reader.onload = (event) => {
                              const img = new Image();
                              img.onload = () => {
                                const canvas = document.createElement("canvas");
                                const size = 150;
                                canvas.width = size;
                                canvas.height = size;
                                const ctx = canvas.getContext("2d");
                                if (ctx) {
                                  const minDim = Math.min(img.width, img.height);
                                  const sx = (img.width - minDim) / 2;
                                  const sy = (img.height - minDim) / 2;
                                  ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);
                                  const compressedBase64 = canvas.toDataURL("image/jpeg", 0.7);
                                  setEmpFormPhotoUrl(compressedBase64);
                                }
                              };
                              img.src = event.target?.result as string;
                            };
                            reader.readAsDataURL(file);
                          }}
                        />
                      </label>
                      {empFormPhotoUrl && (
                        <button
                          type="button"
                          onClick={() => setEmpFormPhotoUrl("")}
                          className="bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 text-[10px] font-bold px-3 py-1.5 rounded-lg transition cursor-pointer"
                        >
                          ลบรูปออก
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Visual Fields groups */}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">ชื่อ-นามสกุลพนักงาน *</label>
                    <input 
                      type="text" 
                      required
                      placeholder="เช่น สมชาย มีความรู้สึก"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-sky-500"
                      value={empFormName}
                      onChange={(e) => setEmpFormName(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">ตำแหน่งในร้าน *</label>
                    <input 
                      type="text" 
                      required
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-sky-500"
                      value={empFormRole}
                      onChange={(e) => setEmpFormRole(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">ประเภทค่าจ้าง *</label>
                    <select
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-sky-500 bg-white"
                      value={empFormSalaryType}
                      onChange={(e) => setEmpFormSalaryType(e.target.value as SalaryType)}
                    >
                      <option value="monthly">รายเดือนคงที่ (Monthly)</option>
                      <option value="daily">รายวัน (Daily)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">วันที่เริ่มงาน / วันแรกที่เข้ามา *</label>
                    <input 
                      type="date" 
                      required
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-sky-500"
                      value={empFormStartDate}
                      onChange={(e) => setEmpFormStartDate(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">รหัส PIN ลงเวลา (เลข 4 หลักเท่านั้น) *</label>
                    <input 
                      type="text" 
                      required
                      maxLength={4}
                      minLength={4}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-sky-500 font-mono tracking-widest"
                      value={empFormPin}
                      onChange={(e) => setEmpFormPin(e.target.value.replace(/[^0-9]/g, ""))}
                    />
                  </div>
                </div>

                {/* Sub grid for Rates */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 bg-slate-50 p-4 rounded-2xl border border-slate-100">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      {empFormSalaryType === "monthly" ? "อัตราเดือนฐาน (บาท)" : "อัตราจ้างรายวัน (บาท)"}
                    </label>
                    <input 
                      type="number"
                      required
                      min={0}
                      className="w-full border border-slate-300 rounded-lg px-2 text-center py-1.5 text-xs focus:outline-none focus:border-sky-500 bg-white"
                      value={empFormBaseSalary}
                      onChange={(e) => setEmpFormBaseSalary(Number(e.target.value))}
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      ค่าโอที (บาท / ชม.) {settings.enableOT === false && <span className="text-red-500">(ปิดใช้งาน)</span>}
                    </label>
                    <input 
                      type="number"
                      required
                      min={0}
                      disabled={settings.enableOT === false}
                      className={`w-full border border-slate-300 rounded-lg px-2 text-center py-1.5 text-xs focus:outline-none focus:border-sky-500 ${settings.enableOT === false ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'bg-white'}`}
                      value={settings.enableOT === false ? 0 : empFormOtRate}
                      onChange={(e) => setEmpFormOtRate(Number(e.target.value))}
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">หักสาย (บาท / นาที)</label>
                    <input 
                      type="number"
                      required
                      min={0}
                      className="w-full border border-slate-300 rounded-lg px-2 text-center py-1.5 text-xs focus:outline-none focus:border-sky-500 bg-white"
                      value={empFormLateDeduction}
                      onChange={(e) => setEmpFormLateDeduction(Number(e.target.value))}
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">หักขาดงาน (บาท / วัน)</label>
                    <input 
                      type="number"
                      required
                      min={0}
                      className="w-full border border-slate-300 rounded-lg px-2 text-center py-1.5 text-xs focus:outline-none focus:border-sky-500 bg-white"
                      value={empFormAbsentDeduction}
                      onChange={(e) => setEmpFormAbsentDeduction(Number(e.target.value))}
                    />
                  </div>
                </div>

                {/* Scheduled Days Selector */}
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-2">ตารางทำงานประจำ (ติ๊กวันที่พนักงานต้องเข้าเพื่อคำนวณขาดงานอัตโนมัติ)</label>
                  <div className="flex gap-2">
                    {[1, 2, 3, 4, 5, 6, 0].map((day) => {
                      const selected = empFormWorkDays.includes(day);
                      return (
                        <button
                          type="button"
                          key={day}
                          className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition ${
                            selected 
                              ? "bg-slate-800 text-white shadow-xs" 
                              : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                          }`}
                          onClick={() => toggleDayInForm(day)}
                        >
                          {getThaiShortWeekday(day)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Submits buttons */}
                <div className="flex gap-3 justify-end pt-4 border-t border-slate-100">
                  <button
                    type="button"
                    className="border border-slate-300 hover:bg-slate-50 text-neutral-700 px-4 py-2 rounded-xl text-sm transition"
                    onClick={() => setShowEditEmpModal(null)}
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="submit"
                    className="bg-sky-600 hover:bg-sky-700 text-white px-5 py-2 rounded-xl text-sm font-bold shadow-xs transition"
                  >
                    บันทึกการแก้ไข
                  </button>
                </div>

              </form>
            </div>
          </div>
        )}

        {/* ======================================= */}
        {/* =    TAB 3: REPORTS & PAYROLL SUMMER   = */}
        {/* ======================================= */}
        {activeTab === "reports" && (
          <div>
            
            {/* Control Panel: Year Month filtering + Exports */}
            <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs mb-8">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <div>
                  <h2 className="text-md font-bold text-slate-900">สรุปรายงานบัญชีและเงินเดือนอัตโนมัติ</h2>
                  <p className="text-xs text-slate-500">คำนวณเบี้ยประจำสะสม ค่าโอที หักสาย หรือหักขาดอัตโนมัติรายเดือนและส่งออก Excel</p>
                </div>

                <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
                  
                  {/* Select month */}
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-400 font-semibold uppercase">ประจำเดือน:</span>
                    <select
                      className="bg-slate-100 border-0 rounded-xl px-3 py-2 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-white"
                      value={reportMonth}
                      onChange={(e) => setReportMonth(Number(e.target.value))}
                    >
                      <option value={1}>มกราคม (Jan)</option>
                      <option value={2}>กุมภาพันธ์ (Feb)</option>
                      <option value={3}>มีนาคม (Mar)</option>
                      <option value={4}>เมษายน (Apr)</option>
                      <option value={5}>พฤษภาคม (May)</option>
                      <option value={6}>มิถุนายน (June)</option>
                      <option value={7}>กรกฎาคม (July)</option>
                      <option value={8}>สิงหาคม (Aug)</option>
                      <option value={9}>กันยายน (Sept)</option>
                      <option value={10}>ตุลาคม (Oct)</option>
                      <option value={11}>พฤศจิกายน (Nov)</option>
                      <option value={12}>ธันวาคม (Dec)</option>
                    </select>
                  </div>

                  {/* Select Year */}
                  <div className="flex items-center gap-2">
                    <select
                      className="bg-slate-100 border-0 rounded-xl px-3 py-2 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-white"
                      value={reportYear}
                      onChange={(e) => setReportYear(Number(e.target.value))}
                    >
                      <option value={2026}>พ.ศ. 2569 (2026)</option>
                      <option value={2025}>พ.ศ. 2568 (2025)</option>
                    </select>
                  </div>

                  {/* Excel Download button */}
                  <button
                    className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-4.5 py-2 rounded-xl shadow-xs transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                    onClick={triggerExcelExport}
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>ดาวน์โหลดไฟล์ Excel (CSV)</span>
                  </button>

                  {/* PDF Download button */}
                  <button
                    disabled={pdfExportLoading}
                    className="bg-rose-600 hover:bg-rose-700 disabled:bg-rose-400 text-white text-xs font-bold px-4.5 py-2 rounded-xl shadow-xs transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                    onClick={triggerPDFExport}
                  >
                    {pdfExportLoading ? (
                      <>
                        <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                        <span>{pdfExportProgress || "กำลังสร้าง PDF..."}</span>
                      </>
                    ) : (
                      <>
                        <FileDown className="w-4 h-4" />
                        <span>ดาวน์โหลดรายงาน PDF ประจำเดือน</span>
                      </>
                    )}
                  </button>

                </div>
              </div>

              {/* Visual Mini Metrics Cards Panel */}
              <div className={`grid grid-cols-2 ${settings.enableOT !== false ? 'lg:grid-cols-4' : 'lg:grid-cols-2'} gap-4 mt-6 pt-6 border-t border-slate-100`}>
                <div className="bg-slate-50 border border-slate-100 p-4 rounded-2xl">
                  <span className="text-[10px] text-zinc-400 font-bold block mb-1 uppercase tracking-wider">งบสุทธิกำลังจ่าย (Total Payroll)</span>
                  <span className="text-xl md:text-2xl font-bold text-slate-800">{summaryTotalSalaryBudget.toLocaleString()} <span className="text-xs font-medium">บาท</span></span>
                </div>
                {settings.enableOT !== false && (
                  <div className="bg-emerald-50/40 border border-indigo-100/50 p-4 rounded-2xl">
                    <span className="text-[10px] text-emerald-500 font-bold block mb-1 uppercase tracking-wider">มูลค่าล่วงเวลาสะสม (Total OT Paid)</span>
                    <span className="text-xl md:text-2xl font-bold text-emerald-750">{summaryTotalOtPay.toLocaleString()} <span className="text-xs font-medium">บาท</span></span>
                  </div>
                )}
                <div className="bg-red-50/40 border border-red-100/50 p-4 rounded-2xl">
                  <span className="text-[10px] text-red-500 font-bold block mb-1 uppercase tracking-wider">ค่าปรับหักมาสายรวม (Late Deductions)</span>
                  <span className="text-xl md:text-2xl font-bold text-red-750">{summaryTotalFines.toLocaleString()} <span className="text-xs font-medium">บาท</span></span>
                </div>
                {settings.enableOT !== false && (
                  <div className="bg-amber-50/40 border border-amber-100/50 p-4 rounded-2xl">
                    <span className="text-[10px] text-amber-500 font-bold block mb-1 uppercase tracking-wider">ชั่วโมงล่วงเวลาทั้งหมด (Accumulated OT)</span>
                    <span className="text-xl md:text-2xl font-bold text-amber-700">{summaryTotalOTHours} <span className="text-xs font-medium">ชั่วโมง</span></span>
                  </div>
                )}
              </div>
            </div>

            {/* Dashboard Primary Table */}
            <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-zinc-50/50">
                <h3 className="font-bold text-slate-800 text-sm">ตารางรายละเอียดเงินได้ เงินหัก รายบุคคล</h3>
                <span className="text-[10px] bg-slate-200 text-slate-600 px-3 py-1 rounded-full font-semibold">เรียลไทม์ (REALTIME UPDATE)</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs md:text-sm">
                  <thead>
                    <tr className="bg-slate-50/40 text-slate-400 font-bold border-b border-slate-100">
                      <th className="p-4">พนักงาน</th>
                      <th className="p-4">ประเภท</th>
                      <th className="p-4 text-center">วันมาคุม / ต้องมา</th>
                      <th className="p-4 text-center">สาย (ครั้ง)</th>
                      {settings.enableOT !== false && <th className="p-4 text-center">โอที (ชม.)</th>}
                      <th className="p-4 text-right">รายจ่ายพื้นฐาน</th>
                      {settings.enableOT !== false && <th className="p-4 text-right text-indigo-600">ค่าโอที</th>}
                      <th className="p-4 text-right text-red-500">เงินหักทั้งหมด</th>
                      <th className="p-4 text-right">ยอดรับสุทธิ (Net)</th>
                      <th className="p-4 text-center">ตารางย่อย / แก้ไข</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-neutral-700">
                    {activeMonthPayroll.map((p) => {
                      const emp = employees.find(e => e.id === p.employeeId);
                      return (
                        <tr key={p.employeeId} className="hover:bg-slate-50/30 transition-colors">
                          <td className="p-4 font-bold text-slate-900 flex items-center gap-2">
                            <div className="w-7 h-7 rounded-lg bg-zinc-100 text-zinc-700 flex items-center justify-center font-bold text-[10px]">
                              {p.employeeName.substring(0, 1)}
                            </div>
                            <div className="flex flex-col">
                              <span>{p.employeeName}</span>
                              <span className="text-[10px] text-zinc-400 font-normal">{p.role}</span>
                            </div>
                          </td>
                          <td className="p-4">
                            <span className="px-2 py-0.5 rounded text-[10px] uppercase font-bold bg-zinc-100 text-zinc-600">
                              {p.salaryType === "monthly" ? "รายเดือน" : "รายวัน"}
                            </span>
                          </td>
                          <td className="p-4 text-center font-mono">
                            <div className="flex flex-col items-center">
                              <span>{p.presentDays} <span className="text-[10px] text-slate-400">/ {p.presentDays + p.absentDays} วัน</span></span>
                              {(p.sickLeaveDays > 0 || p.personalLeaveDays > 0 || p.vacationLeaveDays > 0) && (
                                <div className="text-[9px] text-slate-400 mt-0.5 flex gap-1 justify-center">
                                  {p.sickLeaveDays > 0 && <span className="text-blue-600">ป่วย {p.sickLeaveDays}</span>}
                                  {p.personalLeaveDays > 0 && <span className="text-indigo-600">กิจ {p.personalLeaveDays}</span>}
                                  {p.vacationLeaveDays > 0 && <span className="text-teal-600">พักร้อน {p.vacationLeaveDays}</span>}
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="p-4 text-center font-mono text-zinc-500">
                            {p.lateDays > 0 ? (
                              <span className="text-red-500 font-bold">{p.lateDays} ครั้ง</span>
                            ) : "0"}
                          </td>
                          {settings.enableOT !== false && (
                            <td className="p-4 text-center font-mono text-amber-700 font-bold">
                              {p.otHours > 0 ? `${p.otHours} ชม.` : "-"}
                            </td>
                          )}
                          <td className="p-4 text-right font-mono">
                            {p.baseEarnings.toLocaleString()} บ.
                          </td>
                          {settings.enableOT !== false && (
                            <td className="p-4 text-right text-indigo-600 font-mono font-bold">
                              {p.otEarnings > 0 ? `+${p.otEarnings.toLocaleString()}` : "0"} บ.
                            </td>
                          )}
                          <td className="p-4 text-right text-red-500 font-mono">
                            {p.totalDeductions > 0 ? `-${p.totalDeductions.toLocaleString()}` : "0"} บ.
                          </td>
                          <td className="p-4 text-right font-bold font-mono text-slate-800 text-md">
                            {p.netSalary.toLocaleString()} บ.
                          </td>
                          <td className="p-4 text-center">
                            <button
                              className="text-xs bg-slate-900 hover:bg-slate-800 text-white font-semibold py-1.5 px-3 rounded-lg transition inline-flex items-center gap-1 cursor-pointer"
                              onClick={() => handleOpenLogEditor(p.employeeId)}
                            >
                              <Calendar className="w-3.5 h-3.5" />
                              <span>ดูสรุปวันลงงาน</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
        {/* LOG CALENDAR LOG EDITOR DRAWER / VIEW POPUP */}
        {showLogEditorEmpId && (() => {
          const emp = employees.find(e => e.id === showLogEditorEmpId)!;
          const payroll = activeMonthPayroll.find(p => p.employeeId === showLogEditorEmpId)!;
          const monthTextThai = [
            "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
            "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"
          ][reportMonth - 1];

          // Generate list of days in reportMonth of reportYear
          const getDaysInMonth = (year: number, month: number) => {
            return new Date(year, month, 0).getDate();
          };
          const totalDays = getDaysInMonth(reportYear, reportMonth);
          const monthStr = reportMonth.toString().padStart(2, "0");

          return (
            <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-40 p-4">
              <div className="bg-white rounded-3xl max-w-4xl w-full p-6 shadow-2xl border border-slate-100 flex flex-col max-h-[90vh] overflow-hidden animate-scaleUp text-left">
                
                {/* Drawer Header */}
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center pb-4 border-b border-slate-100 mb-4 gap-4 flex-shrink-0">
                  <div className="flex items-center gap-3">
                    {emp.photoUrl ? (
                      <img src={emp.photoUrl} alt={emp.name} className="w-10 h-10 rounded-xl object-cover shadow-inner" referrerPolicy="no-referrer" />
                    ) : (
                      <div className={`w-10 h-10 rounded-xl text-white font-bold flex items-center justify-center ${emp.avatarColor}`}>
                        {emp.name.substring(0, 2)}
                      </div>
                    )}
                    <div>
                      <h3 className="font-bold text-sm md:text-md text-slate-900">ข้อมูลและเวลาทำงานส่วนบุคคล: {emp.name}</h3>
                      <p className="text-[11px] text-slate-500">
                        {emp.role} | สิทธิ์และข้อมูลเฉพาะตัวผู้ถือ PIN หรือผู้จัดการเท่านั้น
                      </p>
                    </div>
                  </div>
                  
                  {/* Month Selector in Modal Header */}
                  <div className="flex items-center gap-2 self-stretch sm:self-auto justify-between sm:justify-start">
                    <div className="flex gap-1.5">
                      <select
                        value={reportMonth}
                        onChange={(e) => setReportMonth(Number(e.target.value))}
                        className="bg-slate-100 border border-slate-200 rounded-xl px-2 py-1.5 text-xs font-semibold text-slate-700 focus:outline-none focus:border-indigo-600 cursor-pointer"
                      >
                        {Array.from({ length: 12 }).map((_, i) => (
                          <option key={i + 1} value={i + 1}>
                            {[
                              "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
                              "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."
                            ][i]}
                          </option>
                        ))}
                      </select>
                      <select
                        value={reportYear}
                        onChange={(e) => setReportYear(Number(e.target.value))}
                        className="bg-slate-100 border border-slate-200 rounded-xl px-2 py-1.5 text-xs font-semibold text-slate-700 focus:outline-none focus:border-indigo-600 cursor-pointer"
                      >
                        {[reportYear - 1, reportYear, reportYear + 1].map((y) => (
                          <option key={y} value={y}>
                            พ.ศ. {y + 543}
                          </option>
                        ))}
                      </select>
                    </div>
                    
                    <button 
                      className="bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg p-1.5 px-3 text-xs font-bold transition cursor-pointer"
                      onClick={() => setShowLogEditorEmpId(null)}
                    >
                      ปิด (Close)
                    </button>
                  </div>
                </div>

                {/* Tab switcher inside Drawer */}
                <div className="flex border-b border-slate-100 mb-4 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => setEmpModalTab("dashboard")}
                    className={`flex-1 sm:flex-initial py-2.5 px-4 text-xs sm:text-sm font-bold border-b-2 transition cursor-pointer flex items-center justify-center gap-1.5 ${
                      empModalTab === "dashboard"
                        ? "border-indigo-600 text-indigo-600"
                        : "border-transparent text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>สรุปเงินเดือน & วันลา (My Dashboard)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEmpModalTab("calendar")}
                    className={`flex-1 sm:flex-initial py-2.5 px-4 text-xs sm:text-sm font-bold border-b-2 transition cursor-pointer flex items-center justify-center gap-1.5 ${
                      empModalTab === "calendar"
                        ? "border-indigo-600 text-indigo-600"
                        : "border-transparent text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    <Calendar className="w-4 h-4" />
                    <span>เวลาทำงานรายวัน ({monthTextThai})</span>
                  </button>
                </div>

                {/* Modal Body Scroll Container */}
                <div className="flex-grow overflow-y-auto pr-1 space-y-4">
                  
                  {empModalTab === "dashboard" ? (
                    <div className="space-y-5 animate-fadeIn">
                      
                      {/* Bento-style stats cards */}
                      <div className={`grid grid-cols-2 ${settings.enableOT !== false ? 'md:grid-cols-4' : 'md:grid-cols-3'} gap-3`}>
                        <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200/40 text-left">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block mb-1">ฐานค่าจ้างหลัก</span>
                          <span className="text-md font-bold text-slate-950 font-mono">
                            {payroll.baseSalary.toLocaleString()} บาท
                          </span>
                          <span className="text-[10px] text-slate-500 block mt-0.5">
                            ต่อ{payroll.salaryType === "monthly" ? "เดือน" : "วัน (รายวัน)"}
                          </span>
                        </div>
                        
                        <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200/40 text-left">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block mb-1">วันทำงานจริงเดือนนี้</span>
                          <span className="text-md font-bold text-slate-950 font-mono">
                            {payroll.presentDays} วัน
                          </span>
                          <span className="text-[10px] text-amber-600 block mt-0.5">
                            มาสาย {payroll.lateDays} ครั้ง ({payroll.totalLateMinutes} นาที)
                          </span>
                        </div>

                        {settings.enableOT !== false && (
                          <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200/40 text-left">
                            <span className="text-[10px] uppercase font-bold text-slate-400 block mb-1">ค่าโอทีสะสม (OT)</span>
                            <span className="text-md font-bold text-indigo-600 font-mono">
                              {payroll.otEarnings.toLocaleString()} บาท
                            </span>
                            <span className="text-[10px] text-indigo-500 block mt-0.5">
                              สะสม {payroll.otHours} ชั่วโมง
                            </span>
                          </div>
                        )}

                        <div className="bg-emerald-50 rounded-2xl p-4 border border-emerald-100/50 text-left">
                          <span className="text-[10px] uppercase font-bold text-emerald-700/80 block mb-1">ยอดรับสุทธิโดยประมาณ</span>
                          <span className="text-md font-black text-emerald-700 font-mono">
                            {payroll.netSalary.toLocaleString()} บาท
                          </span>
                          <span className="text-[10px] text-emerald-600 block mt-0.5">
                            สะสม ${monthTextThai}
                          </span>
                        </div>
                      </div>

                      {/* Detailed Breakdown Section */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        
                        {/* Payroll Breakdown Card */}
                        <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs text-left">
                          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-3.5 pb-2 border-b border-slate-100 flex items-center gap-1.5">
                            <FileSpreadsheet className="w-4 h-4 text-slate-400" />
                            <span>รายละเอียดคำนวณรายได้พนักงาน</span>
                          </h4>
                          
                          <div className="space-y-2.5 text-xs">
                            <div className="flex justify-between items-center py-1 border-b border-dashed border-slate-150">
                              <span className="text-slate-500">รูปแบบการจ้างงาน:</span>
                              <span className="font-bold text-slate-800">{payroll.salaryType === "monthly" ? "รายเดือนประจำ" : "รายวันตามชั่วโมง"}</span>
                            </div>
                            <div className="flex justify-between items-center py-1 border-b border-dashed border-slate-150">
                              <span className="text-slate-500">รายได้หลักประจำงวดสะสม:</span>
                              <span className="font-bold text-slate-800 font-mono">{payroll.baseEarnings.toLocaleString()} บาท</span>
                            </div>
                            {settings.enableOT && (
                              <div className="flex justify-between items-center py-1 border-b border-dashed border-slate-150">
                                <span className="text-indigo-600">ค่าล่วงเวลาสะสม (OT Rate: {emp.otRatePerHour}฿/ชม.):</span>
                                <span className="font-bold text-indigo-600 font-mono">+{payroll.otEarnings.toLocaleString()} บาท</span>
                              </div>
                            )}
                            {settings.enableLateDeduction && payroll.lateDeduction > 0 && (
                              <div className="flex justify-between items-center py-1 border-b border-dashed border-slate-150">
                                <span className="text-amber-600">ค่าปรับเข้างานสายสะสม (หักรายนาที):</span>
                                <span className="font-bold text-amber-600 font-mono">-{payroll.lateDeduction.toLocaleString()} บาท</span>
                              </div>
                            )}
                            {payroll.absentDeduction > 0 && (
                              <div className="flex justify-between items-center py-1 border-b border-dashed border-slate-150">
                                <span className="text-red-650 font-semibold">หักขาดงานสะสม (ไม่พบเวลาบันทึก):</span>
                                <span className="font-bold text-red-650 font-mono">-{payroll.absentDeduction.toLocaleString()} บาท</span>
                              </div>
                            )}
                            <div className="flex justify-between items-center pt-2.5 text-sm">
                              <span className="font-bold text-slate-800">รายได้รวมสุทธิ (Net Pay):</span>
                              <span className="font-black text-emerald-600 font-mono">{payroll.netSalary.toLocaleString()} บาท</span>
                            </div>
                          </div>
                        </div>

                        {/* Leave & Tenure Balance Card */}
                        <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-xs text-left space-y-5">
                          <div>
                            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-3 pb-2 border-b border-slate-100 flex items-center gap-1.5">
                              <Calendar className="w-4 h-4 text-slate-400" />
                              <span>สิทธิ์และโควตาวันลาที่ใช้ไป (โควตาเต็มปี)</span>
                            </h4>
                            
                            <div className="space-y-3">
                              {/* Sick Leave */}
                              <div>
                                <div className="flex justify-between text-[11px] mb-1">
                                  <span className="text-slate-500 font-medium">🤒 ลาป่วย (Sick Leave)</span>
                                  <span className="font-bold text-slate-700">{payroll.sickLeaveDays} / {settings.maxSickLeavePerYear ?? 30} วัน</span>
                                </div>
                                <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                                  <div 
                                    className="bg-blue-500 h-full rounded-full transition-all duration-500"
                                    style={{ width: `${Math.min(100, (payroll.sickLeaveDays / Math.max(1, settings.maxSickLeavePerYear ?? 30)) * 100)}%` }}
                                  ></div>
                                </div>
                              </div>

                              {/* Personal Leave */}
                              <div>
                                <div className="flex justify-between text-[11px] mb-1">
                                  <span className="text-slate-500 font-medium">💼 ลากิจ (Personal Leave)</span>
                                  <span className="font-bold text-slate-700">{payroll.personalLeaveDays} / {settings.maxPersonalLeavePerYear ?? 6} วัน</span>
                                </div>
                                <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                                  <div 
                                    className="bg-indigo-500 h-full rounded-full transition-all duration-500"
                                    style={{ width: `${Math.min(100, (payroll.personalLeaveDays / Math.max(1, settings.maxPersonalLeavePerYear ?? 6)) * 100)}%` }}
                                  ></div>
                                </div>
                              </div>

                              {/* Vacation Leave */}
                              <div>
                                <div className="flex justify-between text-[11px] mb-1">
                                  <span className="text-slate-500 font-medium">🌴 ลาพักร้อน (Vacation Leave)</span>
                                  <span className="font-bold text-slate-700">{payroll.vacationLeaveDays} / {settings.maxVacationLeavePerYear ?? 6} วัน</span>
                                </div>
                                <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                                  <div 
                                    className="bg-teal-500 h-full rounded-full transition-all duration-500"
                                    style={{ width: `${Math.min(100, (payroll.vacationLeaveDays / Math.max(1, settings.maxVacationLeavePerYear ?? 6)) * 100)}%` }}
                                  ></div>
                                </div>
                              </div>
                            </div>
                          </div>

                          {/* Tenure Card info */}
                          <div className="bg-slate-50/50 rounded-xl p-3 border border-slate-100 text-xs">
                            <div className="flex justify-between items-center">
                              <span className="text-slate-500 font-medium">📅 อายุการทำงานสะสม:</span>
                              <span className="font-bold text-slate-800">{calculateTenure(emp.startDate || "").text}</span>
                            </div>
                            <div className="flex justify-between items-center mt-1">
                              <span className="text-slate-500 font-medium">📍 วันเริ่มงานจริง:</span>
                              <span className="font-mono text-slate-700">{emp.startDate}</span>
                            </div>
                          </div>
                        </div>

                      </div>

                      {/* Standard Work Schedule Details */}
                      <div className="bg-slate-50 border border-slate-200/50 rounded-2xl p-4.5 text-left">
                        <h4 className="text-xs font-bold text-slate-800 mb-2.5 flex items-center gap-1.5">
                          <Clock className="w-4 h-4 text-slate-500" />
                          <span>ตารางเข้างานมาตรฐานและข้อตกลง</span>
                        </h4>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs text-slate-600">
                          <div>
                            <span className="text-slate-400 block text-[10px] uppercase font-bold">ตารางวันทำงานประจำสัปดาห์</span>
                            <span className="font-medium text-slate-800">
                              {emp.workDays.length === 7 ? "ทำทุกวัน" : emp.workDays.map(d => getThaiShortWeekday(d)).join(", ")}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-400 block text-[10px] uppercase font-bold">เวลาเข้า-ออกงานมาตรฐาน</span>
                            <span className="font-medium text-slate-800">{settings.standardClockIn} น. - {settings.standardClockOut} น.</span>
                          </div>
                          <div>
                            <span className="text-slate-400 block text-[10px] uppercase font-bold">โอทีมาตรฐาน (ล่วงเวลา)</span>
                            <span className="font-medium text-slate-800">
                              {settings.enableOT !== false ? `อนุญาตคิด OT (${emp.otRatePerHour} บาท/ชม.)` : "ไม่เปิดใช้งาน OT"}
                            </span>
                          </div>
                        </div>
                      </div>

                    </div>
                  ) : (
                    <div className="space-y-4 animate-fadeIn">
                      
                      <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-100 text-xs text-slate-500 leading-relaxed flex items-center gap-2 text-left">
                        <HelpCircle className="w-4 h-4 text-slate-500 flex-shrink-0" />
                        <span><b>คำแนะนำสำหรับผู้จัดการ/พนักงาน:</b> ระบบจะแสดงปฏิทินของทุกวัน หากวันใดตรงกับตารางเข้างานของพนักงานแต่ไม่มีประวัติลงเวลาระบบจะ มาร์กเป็น "ขาดงาน (Absent)" คุณสามารถกด <b>"แก้ไขเวลาทำงาน"</b> ด้านข้างของแต่ละวันเพื่อเปิดประวัติ เขียนทับ เพิ่ม/ลบเวลาเข้า-ออก หรือแก้ไขรายได้/รายหักได้ด้วยมือ</span>
                      </div>

                      {/* List of Dates */}
                      <div className="border border-slate-200/60 rounded-2xl overflow-hidden divide-y divide-slate-100 shadow-xs text-left">
                        {Array.from({ length: totalDays }).map((_, index) => {
                          const dayVal = index + 1;
                          const dateStr = `${reportYear}-${monthStr}-${dayVal.toString().padStart(2, "0")}`;
                          const dayOfWeek = new Date(dateStr).getDay();
                          const isScheduled = emp.workDays.includes(dayOfWeek);
                          
                          // Look for record
                          const record = attendance.find(a => a.employeeId === emp.id && a.date === dateStr);
                          
                          let displayStatus: string = "";
                          let displayBadgeColor: string = "";

                          if (record) {
                            if (record.status === "present") {
                              displayStatus = "✅ มาทำงานปกติ (On-Time)";
                              displayBadgeColor = "text-emerald-700 bg-emerald-50 border border-indigo-150";
                            } else if (record.status === "late") {
                              displayStatus = `⚠️ มาทำงานสาย (${record.lateMinutes} นาที)`;
                              displayBadgeColor = "text-amber-700 bg-amber-50 border border-amber-150";
                            } else if (record.status === "absent") {
                              displayStatus = "❌ ขาดงาน (Absent)";
                              displayBadgeColor = "text-red-700 bg-red-50 border border-red-150 font-semibold";
                            } else if (record.status === "rest_day") {
                              displayStatus = "🏠 วันหยุดทำงาน (Rest Day)";
                              displayBadgeColor = "text-zinc-500 bg-zinc-100";
                            } else if (record.status === "sick_leave") {
                              displayStatus = "🤒 ลาป่วย (Sick Leave)";
                              displayBadgeColor = "text-blue-700 bg-blue-50 border border-blue-150 font-semibold";
                            } else if (record.status === "personal_leave") {
                              displayStatus = "💼 ลากิจ (Personal Leave)";
                              displayBadgeColor = "text-indigo-700 bg-indigo-50 border border-indigo-150 font-semibold";
                            } else if (record.status === "vacation_leave") {
                              displayStatus = "🌴 ลาพักร้อน (Vacation Leave)";
                              displayBadgeColor = "text-teal-700 bg-teal-50 border border-teal-150 font-semibold";
                            }
                          } else {
                            // Not recorded in database
                            if (isScheduled) {
                              displayStatus = "❌ ขาดงาน (ระบบมาร์กสุทธิอัตโนมัติ)";
                              displayBadgeColor = "text-red-650 bg-red-50/20 text-slate-400";
                            } else {
                              displayStatus = "🏠 วันหยุดประจำสัปดาห์";
                              displayBadgeColor = "text-slate-300 bg-slate-50/30";
                            }
                          }

                          return (
                            <div key={dayVal} className="p-3.5 flex flex-col md:flex-row justify-between items-start md:items-center gap-3 hover:bg-slate-50/40 transition">
                              <div className="text-xs">
                                <span className="font-bold text-slate-900 block md:inline-block md:w-32">
                                  วันที่ {dayVal} {monthTextThai} ({getThaiShortWeekday(dayOfWeek)})
                                </span>
                                <span className={`inline-block px-2 py-0.5 rounded text-[10px] ${displayBadgeColor} md:ml-2`}>
                                  {displayStatus}
                                </span>
                              </div>

                              <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
                                {record && (
                                  <>
                                    <div>
                                      <span className="text-slate-400">เข้า:</span> <b className="text-zinc-800">{record.clockIn ? record.clockIn.substring(0, 5) : "--:--"} น.</b>
                                    </div>
                                    <div>
                                      <span className="text-slate-400 font-semibold">ออก:</span> <b className="text-zinc-800">{record.clockOut ? record.clockOut.substring(0, 5) : "--:--"} น.</b>
                                    </div>
                                    {settings.enableOT !== false && record.otMinutes > 0 && (
                                      <div className="text-indigo-600">
                                        <span>โอที:</span> <b>{Math.floor(record.otMinutes / 60)} ชม. {record.otMinutes % 60} น.</b>
                                      </div>
                                    )}
                                    {record.deductions > 0 && (
                                      <div className="text-red-600 font-semibold">
                                        <span>หักเงิน:</span> <b>-{record.deductions} บาท</b>
                                      </div>
                                    )}
                                  </>
                                )}

                                {isAdminMode && (
                                  <button
                                    className="bg-white border border-slate-200/80 hover:border-slate-300 text-slate-700 font-semibold text-[11px] px-2.5 py-1 rounded transition cursor-pointer"
                                    onClick={() => handleSelectDayToEdit(dateStr, emp.id)}
                                  >
                                    แก้ไขเวลาทำงาน
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                    </div>
                  )}

                </div>

              </div>
            </div>
          );
        })()}

        {/* LOG DAY MANUAL CORRECTOR DIALOG POPUP */}
        {manualRecordEdit && (() => {
          const emp = employees.find(e => e.id === manualRecordEdit.employeeId)!;
          return (
            <div className="fixed inset-0 bg-black/70 backdrop-blur-xs flex items-center justify-center z-50 p-4">
              <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-100 relative animate-scaleUp">
                <div className="absolute top-0 inset-x-0 h-1.5 bg-slate-800"></div>

                <div className="flex justify-between items-center mb-3">
                  <h3 className="font-bold text-slate-900 text-sm">การแก้ไขเวลาลงงานพิเศษ (Manual correction)</h3>
                  <button onClick={() => setManualRecordEdit(null)} className="text-slate-400 hover:text-slate-600">
                    <X className="w-5 h-5 animate-pulse" />
                  </button>
                </div>

                <p className="text-xs text-slate-500 mb-4">
                  แก้ไขข้อมูลของ <b>{emp.name.split(" ")[0]}</b> ประจำวันที่ <b>{manualRecordEdit.date}</b>
                </p>

                <div className="space-y-4 text-xs">
                  
                  {/* Status Selection */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">ปรับสถานะการทำงาน</label>
                    <select
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-slate-800 bg-white"
                      value={manualRecordEdit.status}
                      onChange={(e) => setManualRecordEdit(prev => {
                        const status = e.target.value as AttendanceRecord["status"];
                        return {
                          ...prev!,
                          status,
                          // clear times if absent, rest day, or leave anyway
                          clockIn: status === "absent" || status === "rest_day" || status === "sick_leave" || status === "personal_leave" || status === "vacation_leave" ? null : (prev!.clockIn || "08:30"),
                          clockOut: status === "absent" || status === "rest_day" || status === "sick_leave" || status === "personal_leave" || status === "vacation_leave" ? null : (prev!.clockOut || "17:30")
                        };
                      })}
                    >
                      <option value="present">ปกติมาตรงเวลา (Present)</option>
                      <option value="late">มาเข้าสาย (Late)</option>
                      <option value="absent">ขาดงาน / ไม่ได้ลงเวลางาน (Absent / No entry)</option>
                      <option value="rest_day">วันหยุด ไม่คิดค่าจ้าง (Rest Day)</option>
                      <option value="sick_leave">ลาป่วย (Sick Leave)</option>
                      <option value="personal_leave">ลากิจ (Personal Leave)</option>
                      <option value="vacation_leave">ลาพักร้อน (Vacation Leave)</option>
                    </select>
                  </div>

                  {/* Manual Clock-in & out override */}
                  {manualRecordEdit.status !== "absent" && 
                   manualRecordEdit.status !== "rest_day" && 
                   manualRecordEdit.status !== "sick_leave" && 
                   manualRecordEdit.status !== "personal_leave" && 
                   manualRecordEdit.status !== "vacation_leave" && (
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">เวลาเข้างาน (HH:MM)</label>
                        <input
                          type="text"
                          placeholder="เช่น 08:30"
                          className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-slate-800 text-center font-mono"
                          value={manualRecordEdit.clockIn || ""}
                          onChange={(e) => setManualRecordEdit(prev => ({ ...prev!, clockIn: e.target.value }))}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">เวลาออกงาน (HH:MM)</label>
                        <input
                          type="text"
                          placeholder="เช่น 17:30"
                          className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-slate-800 text-center font-mono"
                          value={manualRecordEdit.clockOut || ""}
                          onChange={(e) => setManualRecordEdit(prev => ({ ...prev!, clockOut: e.target.value }))}
                        />
                      </div>
                    </div>
                  )}

                  {/* Manual notes */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">หมายเหตุของรายการ (Notes)</label>
                    <input
                      type="text"
                      placeholder="เช่น อนุมัติย้อนหลัง, ลาป่วยมีใบรับรอง, ยกเว้นเงินหัก"
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-slate-800"
                      value={manualRecordEdit.notes || ""}
                      onChange={(e) => setManualRecordEdit(prev => ({ ...prev!, notes: e.target.value }))}
                    />
                  </div>

                  {/* Quick bypass warning */}
                  <div className="bg-yellow-50 text-[10px] text-yellow-700 p-3 rounded-lg border border-yellow-250 leading-relaxed">
                    🚨 <b>คำเตือน:</b> การเขียนทับแบบจำลองแมนนวลจะข้ามการลงเวลาผ่านแผง PIN ชั่วคราว และปรับยอดเวลา สรุปรายเดือนทันทีเพื่อความรวดเร็วในการจัดพิมพ์สรุปผล
                  </div>

                  {/* Submission triggers */}
                  <div className="flex gap-2 pt-2">
                    <button
                      className="flex-1 border border-slate-300 hover:bg-slate-50 px-4 py-2 rounded-xl text-slate-600"
                      onClick={() => setManualRecordEdit(null)}
                    >
                      ปิด / ยกเลิก
                    </button>
                    <button
                      className="flex-1 bg-slate-900 hover:bg-slate-800 text-white font-bold py-2 rounded-xl"
                      onClick={handleSaveManualRecord}
                    >
                      บันทึกประวัติแก้แมนนวล
                    </button>
                  </div>

                </div>

              </div>
            </div>
          );
        })()}

        {/* ======================================= */}
        {/* =        TAB 4: CONFIG SETTINGS       = */}
        {/* ======================================= */}
        {/* ======================================= */}
        {/* =        TAB 4: CONFIG SETTINGS       = */}
        {/* ======================================= */}
        {activeTab === "settings" && (
          <div className="max-w-4xl mx-auto space-y-6">
            
            {/* รหัสเชื่อมต่อร้านสำหรับพนักงาน */}
            <div className="bg-indigo-50 border border-indigo-100 rounded-3xl p-6 shadow-xs relative overflow-hidden text-left animate-fadeIn">
              <div className="absolute right-0 top-0 translate-x-4 -translate-y-4 w-32 h-32 bg-indigo-100 rounded-full opacity-30 select-none pointer-events-none"></div>
              <h2 className="text-md font-bold text-indigo-950 mb-1 flex items-center gap-2">
                <Navigation className="w-5 h-5 text-indigo-600" />
                <span>รหัสเชื่อมต่อร้านสำหรับให้พนักงานสแตมป์งานบนมือถือตนเอง</span>
              </h2>
              <p className="text-xs text-indigo-700/80 mb-5">
                ส่งรหัสร้านค้านี้ให้พนักงานของคุณกรอกในหน้าจอสำหรับพนักงาน (มือถือส่วนตัว) เพื่อเชื่อมต่อเครื่องกับระบบร้านค้านี้โดยตรง พนักงานจะสามารถลงเวลาทำงานได้สะดวก แต่ไม่สามารถดูหรือแก้ไขข้อมูลเงินเดือนและพนักงานของผู้อื่นได้
              </p>
              
              {isEditingShopId ? (
                <div className="space-y-3 bg-white p-4 rounded-2xl border border-indigo-100 shadow-sm relative z-10">
                  <div className="text-xs font-bold text-slate-700">เปลี่ยนรหัสร้านค้าของคุณ:</div>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <div className="flex-1 flex gap-2">
                      <input
                        type="text"
                        className="flex-1 border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono focus:outline-none focus:border-indigo-600 bg-white"
                        placeholder="กรอกรหัสร้านใหม่ (เช่น my_store_1)"
                        value={newShopIdInput}
                        onChange={(e) => {
                          setNewShopIdInput(e.target.value.replace(/[^a-zA-Z0-9_]/g, ""));
                          setChangeShopIdError(null);
                        }}
                        disabled={changeShopIdLoading}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
                          let randStr = "";
                          for (let i = 0; i < 16; i++) {
                            randStr += chars.charAt(Math.floor(Math.random() * chars.length));
                          }
                          setNewShopIdInput(randStr);
                          setChangeShopIdError(null);
                        }}
                        disabled={changeShopIdLoading}
                        className="bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-xs font-bold px-3 py-2 rounded-xl transition flex items-center gap-1 cursor-pointer"
                        title="สุ่มรหัสร้านแบบยากๆ มั่วๆ"
                      >
                        <span>🎲 สุ่มรหัสยาก</span>
                      </button>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={handleSaveNewShopId}
                        disabled={changeShopIdLoading}
                        className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-4 py-2 rounded-xl transition flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {changeShopIdLoading ? "กำลังบันทึก..." : "บันทึกและเปลี่ยน"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsEditingShopId(false);
                          setChangeShopIdError(null);
                        }}
                        disabled={changeShopIdLoading}
                        className="bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-medium px-4 py-2 rounded-xl transition cursor-pointer"
                      >
                        ยกเลิก
                      </button>
                    </div>
                  </div>
                  <p className="text-[10px] text-amber-600 font-medium">
                    ⚠️ การเปลี่ยนรหัสเชื่อมต่อจะส่งผลให้พนักงานที่ใช้รหัสเชื่อมต่อเดิมต้องกรอกรหัสใหม่เพื่อเชื่อมต่อใหม่อีกครั้งเพื่อความปลอดภัย
                  </p>
                  {changeShopIdError && (
                    <div className="bg-red-50 border border-red-100 rounded-xl p-2.5 text-[10px] text-red-600">
                      {changeShopIdError}
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-4">
                  <div className="flex-1 bg-white border border-indigo-200 rounded-3xl p-4 font-mono text-xs text-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5 shadow-sm">
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block sm:inline">รหัสเชื่อมต่อ:</span>
                      <span className="font-bold text-slate-900 select-all text-sm tracking-wider bg-indigo-50/50 px-3 py-1.5 rounded-xl border border-indigo-100/30 block sm:inline text-center sm:text-left">{settings.connectionCode || user?.uid || "กำลังโหลด..."}</span>
                    </div>
                    <div className="flex items-center justify-center sm:justify-end gap-2 border-t sm:border-t-0 pt-3 sm:pt-0 border-slate-100">
                      <button
                        type="button"
                        onClick={() => {
                          const code = settings.connectionCode || user?.uid;
                          if (code) {
                            navigator.clipboard.writeText(code);
                            setCopiedShopId(true);
                            setTimeout(() => setCopiedShopId(false), 2000);
                          }
                        }}
                        className="text-xs font-bold text-indigo-600 hover:text-indigo-800 bg-indigo-50 hover:bg-indigo-100/70 transition cursor-pointer flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl shrink-0 border border-indigo-100"
                      >
                        <span>{copiedShopId ? "คัดลอกแล้ว! ✅" : "📋 คัดลอกรหัส"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setNewShopIdInput(settings.connectionCode || user?.uid || "");
                          setIsEditingShopId(true);
                          setChangeShopIdError(null);
                        }}
                        className="text-xs font-bold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 transition cursor-pointer flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl shrink-0 border border-slate-200"
                      >
                        <span>✏️ แก้ไขรหัส</span>
                      </button>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-500 max-w-xs self-center lg:self-start lg:pt-1">
                    * แชร์ลิงก์นี้ให้พนักงาน และใช้รหัสเชื่อมต่อนี้สำหรับเชื่อมต่อเครื่องของพนักงานเพื่อลงเวลาทำงาน
                    <button
                      type="button"
                      onClick={() => setShowInstallGuideModal(true)}
                      className="block mt-1 text-[11px] font-bold text-indigo-600 hover:underline cursor-pointer text-left"
                    >
                      📱 วิธีติดตั้งเป็นไอคอนบนหน้าจอมือถือพนักงาน
                    </button>
                  </div>
                </div>
              )}
              {changeShopIdSuccess && (
                <div className="mt-3 bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-xs text-emerald-700 font-semibold animate-fadeIn">
                  เปลี่ยนรหัสเชื่อมต่อสำเร็จแล้ว! 🎉 พนักงานสามารถเข้าสู่ระบบโดยใช้รหัสเชื่อมต่อใหม่นี้ได้ทันที
                </div>
              )}
            </div>

            {/* Standard Times settings */}
            <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs">
              
              <h2 className="text-md font-bold text-slate-900 mb-1">ตั้งค่าเบื้องต้นของพนักงานและร้านค้า</h2>
              <p className="text-xs text-slate-500 mb-6">ตั้งเวลาเข้างาน ตารางพักเบรคมาตรฐานของร้าน เพื่อคำนวณเบี้ยประความถูกต้องของสุทธิโอที</p>
              
              <div className="space-y-4">
                {/* Store name */}
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">ชื่อร้านค้า / องค์กรที่แสดง</label>
                  <input 
                    type="text" 
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-slate-800"
                    value={settings.storeName}
                    onChange={(e) => setSettings(prev => ({ ...prev, storeName: e.target.value }))}
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">เวลาเริ่มงานมาตรฐาน (Clock-In Target)</label>
                    <input 
                    type="time" 
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-slate-800"
                    value={settings.workStartTime}
                    onChange={(e) => setSettings(prev => ({ ...prev, workStartTime: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">เวลาเลิกงานมาตรฐาน (Clock-Out Target)</label>
                  <input 
                    type="time" 
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-slate-800"
                    value={settings.workEndTime}
                    onChange={(e) => setSettings(prev => ({ ...prev, workEndTime: e.target.value }))}
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">เริ่มพักเบรคกลางวัน</label>
                  <input 
                    type="time" 
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-slate-800 animate-slideDown"
                    value={settings.breakStartTime}
                    onChange={(e) => setSettings(prev => ({ ...prev, breakStartTime: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">หมดเวลาพักเบรค</label>
                  <input 
                    type="time" 
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-slate-800 animate-slideDown"
                    value={settings.breakEndTime}
                    onChange={(e) => setSettings(prev => ({ ...prev, breakEndTime: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">ผ่อนผันสาย (นาทีเข้าสายยืดหยุ่น)</label>
                  <input 
                    type="number"
                    min={0}
                    className="w-full border border-slate-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:border-slate-800"
                    value={settings.gracePeriodMinutes}
                    onChange={(e) => setSettings(prev => ({ ...prev, gracePeriodMinutes: Number(e.target.value) }))}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-slate-100">
                <div className="flex items-center justify-between bg-slate-50 p-3 rounded-2xl border border-slate-200/50">
                  <div>
                    <span className="font-bold text-xs text-slate-800 block">หักเงินกรณีเข้างานสาย</span>
                    <span className="text-[10px] text-slate-400">ถ้าเปิดระบบจะหักเงินสะสมเมื่อสาย</span>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer shrink-0">
                    <input 
                      type="checkbox" 
                      checked={settings.enableLateDeduction !== false} 
                      className="sr-only peer"
                      onChange={(e) => setSettings(prev => ({ ...prev, enableLateDeduction: e.target.checked }))}
                    />
                    <div className="w-10 h-5.5 bg-zinc-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-4.5 after:w-4.5 after:transition-all peer-checked:bg-indigo-600"></div>
                  </label>
                </div>

                <div className="flex items-center justify-between bg-slate-50 p-3 rounded-2xl border border-slate-200/50">
                  <div>
                    <span className="font-bold text-xs text-slate-800 block">เปิดใช้งานคำนวณโอที (OT)</span>
                    <span className="text-[10px] text-slate-400">ถ้าปิดระบบจะไม่มีการคิดและแสดงชั่วโมงโอที</span>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer shrink-0">
                    <input 
                      type="checkbox" 
                      checked={settings.enableOT !== false} 
                      className="sr-only peer"
                      onChange={(e) => setSettings(prev => ({ ...prev, enableOT: e.target.checked }))}
                    />
                    <div className="w-10 h-5.5 bg-zinc-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-4.5 after:w-4.5 after:transition-all peer-checked:bg-indigo-600"></div>
                  </label>
                </div>
              </div>

              {/* Leave Deductions Configuration */}
              <div className="pt-4 mt-4 border-t border-slate-100">
                <span className="text-xs font-bold text-slate-800 block mb-2.5">ตั้งค่าการหักเงินจากการลางาน (Leave Deduction Settings)</span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  
                  <div className="flex items-center justify-between bg-slate-50 p-3 rounded-2xl border border-slate-200/50">
                    <div>
                      <span className="font-bold text-xs text-slate-800 block">หักเงินลาป่วย</span>
                      <span className="text-[10px] text-slate-400">หักเงินเมื่อพนักงานลาป่วย (ปกติไม่หัก)</span>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer shrink-0">
                      <input 
                        type="checkbox" 
                        checked={!!settings.deductSickLeave} 
                        className="sr-only peer"
                        onChange={(e) => setSettings(prev => ({ ...prev, deductSickLeave: e.target.checked }))}
                      />
                      <div className="w-10 h-5.5 bg-zinc-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-4.5 after:w-4.5 after:transition-all peer-checked:bg-indigo-600"></div>
                    </label>
                  </div>

                  <div className="flex items-center justify-between bg-slate-50 p-3 rounded-2xl border border-slate-200/50">
                    <div>
                      <span className="font-bold text-xs text-slate-800 block">หักเงินลากิจ</span>
                      <span className="text-[10px] text-slate-400">หักเงินเมื่อพนักงานลากิจ (ปกติหัก)</span>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer shrink-0">
                      <input 
                        type="checkbox" 
                        checked={settings.deductPersonalLeave !== false} 
                        className="sr-only peer"
                        onChange={(e) => setSettings(prev => ({ ...prev, deductPersonalLeave: e.target.checked }))}
                      />
                      <div className="w-10 h-5.5 bg-zinc-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-4.5 after:w-4.5 after:transition-all peer-checked:bg-indigo-600"></div>
                    </label>
                  </div>

                  <div className="flex items-center justify-between bg-slate-50 p-3 rounded-2xl border border-slate-200/50">
                    <div>
                      <span className="font-bold text-xs text-slate-800 block">หักเงินลาพักร้อน</span>
                      <span className="text-[10px] text-slate-400">หักเงินเมื่อพนักงานลาพักร้อน (ปกติไม่หัก)</span>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer shrink-0">
                      <input 
                        type="checkbox" 
                        checked={!!settings.deductVacationLeave} 
                        className="sr-only peer"
                        onChange={(e) => setSettings(prev => ({ ...prev, deductVacationLeave: e.target.checked }))}
                      />
                      <div className="w-10 h-5.5 bg-zinc-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-4.5 after:w-4.5 after:transition-all peer-checked:bg-indigo-600"></div>
                    </label>
                  </div>

                </div>
              </div>

              {/* Absence & Leave Quotas Configuration */}
              <div className="pt-4 mt-6 border-t border-slate-100">
                <span className="text-xs font-bold text-slate-800 block mb-1">
                  โควตาและอัตราหักเงินกรณีขาด/ลาเกินสิทธิ์ (Absence & Leave Quotas)
                </span>
                <p className="text-[10px] text-slate-400 mb-3.5">
                  กำหนดสิทธิ์จำนวนวันที่พนักงานสามารถขาดหรือลาได้ต่อเดือน/ปี หากพนักงานขาดเกินหรือลาเกินโควตาที่ระบุ ระบบจะคำนวณหักเงินตามอัตราที่ท่านกำหนดด้านล่าง
                </p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-slate-50/50 p-4.5 rounded-2xl border border-slate-200/50">
                  {/* Absence Limits */}
                  <div className="space-y-3.5">
                    <span className="text-xs font-bold text-indigo-950 block border-b border-indigo-100/50 pb-1 flex items-center gap-1">
                      🚫 <span>โควตาวันขาดงานสูงสุด (Absence Limits)</span>
                    </span>
                    
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 mb-1">ขาดได้สูงสุด (วัน/เดือน)</label>
                        <input 
                          type="number" 
                          min={0}
                          className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-mono focus:outline-none focus:border-indigo-600"
                          value={settings.maxAbsencesPerMonth ?? ""}
                          onChange={(e) => setSettings(prev => ({ ...prev, maxAbsencesPerMonth: e.target.value === "" ? undefined : Number(e.target.value) }))}
                          placeholder="ไม่จำกัด"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 mb-1">ขาดได้สูงสุด (วัน/ปี)</label>
                        <input 
                          type="number" 
                          min={0}
                          className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-mono focus:outline-none focus:border-indigo-600"
                          value={settings.maxAbsencesPerYear ?? ""}
                          onChange={(e) => setSettings(prev => ({ ...prev, maxAbsencesPerYear: e.target.value === "" ? undefined : Number(e.target.value) }))}
                          placeholder="ไม่จำกัด"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-red-650 mb-1">
                        💸 อัตราหักเงินค่าปรับเมื่อขาดงานเกินสิทธิ์ (บาท/วัน)
                      </label>
                      <input 
                        type="number" 
                        min={0}
                        className="w-full bg-white border border-red-200 focus:border-red-600 rounded-lg px-3 py-1.5 text-xs font-semibold text-red-600 font-mono focus:outline-none"
                        value={settings.exceededAbsenceDeductionPerDay ?? ""}
                        onChange={(e) => setSettings(prev => ({ ...prev, exceededAbsenceDeductionPerDay: e.target.value === "" ? undefined : Number(e.target.value) }))}
                        placeholder="เช่น 500"
                      />
                      <span className="text-[9px] text-red-500 block mt-1">
                        * เมื่อขาดเกินโควตา จะโดนปรับเพิ่มอีกตามจำนวนเงินที่ตั้งไว้นี้ นอกเหนือจากการหักค่าจ้างปกติ
                      </span>
                    </div>
                  </div>

                  {/* Leave Limits */}
                  <div className="space-y-3.5">
                    <span className="text-xs font-bold text-indigo-950 block border-b border-indigo-100/50 pb-1 flex items-center gap-1">
                      📅 <span>โควตาวันลางานสูงสุด (Leave Limits)</span>
                    </span>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 mb-1">ลารวมสูงสุด (วัน/เดือน)</label>
                        <input 
                          type="number" 
                          min={0}
                          className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-mono focus:outline-none focus:border-indigo-600"
                          value={settings.maxLeavesPerMonth ?? ""}
                          onChange={(e) => setSettings(prev => ({ ...prev, maxLeavesPerMonth: e.target.value === "" ? undefined : Number(e.target.value) }))}
                          placeholder="ไม่จำกัด"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 mb-1">ลารวมสูงสุด (วัน/ปี)</label>
                        <input 
                          type="number" 
                          min={0}
                          className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-mono focus:outline-none focus:border-indigo-600"
                          value={settings.maxLeavesPerYear ?? ""}
                          onChange={(e) => setSettings(prev => ({ ...prev, maxLeavesPerYear: e.target.value === "" ? undefined : Number(e.target.value) }))}
                          placeholder="ไม่จำกัด"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-1 border-t border-slate-200/50">
                      <div>
                        <label className="block text-[9px] font-bold text-indigo-600 mb-1">ลากิจ (วัน/ปี)</label>
                        <input 
                          type="number" 
                          min={0}
                          className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs font-mono focus:outline-none"
                          value={settings.maxPersonalLeavePerYear ?? ""}
                          onChange={(e) => setSettings(prev => ({ ...prev, maxPersonalLeavePerYear: e.target.value === "" ? undefined : Number(e.target.value) }))}
                          placeholder="ไม่จำกัด"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-bold text-blue-600 mb-1">ลาป่วย (วัน/ปี)</label>
                        <input 
                          type="number" 
                          min={0}
                          className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs font-mono focus:outline-none"
                          value={settings.maxSickLeavePerYear ?? ""}
                          onChange={(e) => setSettings(prev => ({ ...prev, maxSickLeavePerYear: e.target.value === "" ? undefined : Number(e.target.value) }))}
                          placeholder="ไม่จำกัด"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-bold text-teal-600 mb-1">พักร้อน (วัน/ปี)</label>
                        <input 
                          type="number" 
                          min={0}
                          className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs font-mono focus:outline-none"
                          value={settings.maxVacationLeavePerYear ?? ""}
                          onChange={(e) => setSettings(prev => ({ ...prev, maxVacationLeavePerYear: e.target.value === "" ? undefined : Number(e.target.value) }))}
                          placeholder="ไม่จำกัด"
                        />
                      </div>
                    </div>
                    <span className="text-[9px] text-slate-450 block leading-tight">
                      * วันลาที่เกินโควตารายปีที่กำหนดนี้ จะถูกคำนวณเป็น "ลามีหักเงิน (Unpaid)" ในสรุปผลอัตโนมัติ
                    </span>
                  </div>
                </div>
              </div>

              <div className="bg-slate-50 rounded-2xl p-4 border border-slate-100 text-[11px] leading-relaxed text-slate-500 space-y-1 mt-4">
                <p>💡 <b>หลักธรรมของการจัดการเวลาทำงาน:</b></p>
                <p>• ช่วงเวลาพักเบรคมาตรฐาน (วันละ 60 นาที) จะถูกนำมาลบออกจากเวลางานสุทธิตอนพนักงานกด Clock-out อัตโนมัติ เพื่อให้ได้ผลลัพธ์เป็นชั่วโมงสุทธิทำงานหลัก 8 ชั่วโมง</p>
                <p>• ช่องผ่อนผันสาย: หากท่านตั้งไว้ 5 นาที พนักงานจะเข้างานเวลา 08:35 น. ได้โดยระบบถือว่า <b>"ตรงเวลา"</b> แต่หากเป็น 08:36 น. ระบบจะคิดฐานวินาทีสายสะสม 6 นาทีและลงหักเงินทันที</p>
              </div>

            </div>

          </div>

          {/* GPS Geolocation Restriction Card */}
          <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-4">
              <div>
                <h2 className="text-md font-bold text-slate-900 flex items-center gap-1.5">
                  <MapPin className="w-5 h-5 text-indigo-600" />
                  <span>ระบบจำกัดพื้นที่ลงเวลางานด้วย GPS (Geolocation Restriction)</span>
                </h2>
                <p className="text-xs text-slate-500 mt-1">ป้องกันพนักงานกดสแตมป์เข้างานจากที่บ้าน จำกัดระยะการลงเวลาทำงานให้อยู่ใกล้ร้านค้าเท่านั้น</p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer shrink-0">
                <input 
                  type="checkbox" 
                  checked={!!settings.enableGPS} 
                  className="sr-only peer"
                  onChange={(e) => setSettings(prev => ({ ...prev, enableGPS: e.target.checked }))}
                />
                <div className="w-10 h-5.5 bg-zinc-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-4.5 after:w-4.5 after:transition-all peer-checked:bg-indigo-600"></div>
              </label>
            </div>

            {settings.enableGPS && (
              <div className="space-y-4 animate-slideDown">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                  {/* Latitude */}
                  <div className="md:col-span-4">
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">พิกัด Latitude (ละติจูด)</label>
                    <input 
                      type="number" 
                      step="any"
                      placeholder="เช่น 13.7563"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-slate-800 font-mono"
                      value={settings.gpsLat !== undefined ? settings.gpsLat : ""}
                      onChange={(e) => setSettings(prev => ({ ...prev, gpsLat: e.target.value === "" ? undefined : Number(e.target.value) }))}
                    />
                  </div>

                  {/* Longitude */}
                  <div className="md:col-span-4">
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">พิกัด Longitude (ลองจิจูด)</label>
                    <input 
                      type="number" 
                      step="any"
                      placeholder="เช่น 100.5018"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-slate-800 font-mono"
                      value={settings.gpsLng !== undefined ? settings.gpsLng : ""}
                      onChange={(e) => setSettings(prev => ({ ...prev, gpsLng: e.target.value === "" ? undefined : Number(e.target.value) }))}
                    />
                  </div>

                  {/* Max distance */}
                  <div className="md:col-span-4">
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">รัศมีที่อนุญาตสูงสุด (เมตร)</label>
                    <input 
                      type="number" 
                      min="1"
                      placeholder="เช่น 50"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-slate-800 font-semibold text-indigo-600"
                      value={settings.gpsRadius !== undefined ? settings.gpsRadius : 50}
                      onChange={(e) => setSettings(prev => ({ ...prev, gpsRadius: Number(e.target.value) }))}
                    />
                  </div>
                </div>

                {/* Get Current Location Button */}
                <div className="flex flex-col sm:flex-row gap-3 pt-2">
                  <button
                    type="button"
                    disabled={adminGpsLoading}
                    className="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/60 font-bold text-xs py-3 px-4 rounded-xl transition flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed disabled:bg-slate-50"
                    onClick={() => {
                      setAdminGpsLoading(true);
                      if (!navigator.geolocation) {
                        alert("เบราว์เซอร์นี้ไม่รองรับการดึงพิกัด");
                        setAdminGpsLoading(false);
                        return;
                      }
                      navigator.geolocation.getCurrentPosition(
                        (position) => {
                          setSettings(prev => ({
                            ...prev,
                            gpsLat: Number(position.coords.latitude.toFixed(6)),
                            gpsLng: Number(position.coords.longitude.toFixed(6))
                          }));
                          setAdminGpsLoading(false);
                        },
                        (err) => {
                          alert(`ไม่สามารถดึงตำแหน่งพิกัดปัจจุบันได้: ${err.message}`);
                          setAdminGpsLoading(false);
                        },
                        { enableHighAccuracy: true, timeout: 8000 }
                      );
                    }}
                  >
                    {adminGpsLoading ? (
                      <span className="animate-spin inline-block w-4 h-4 border-2 border-indigo-600 border-t-transparent rounded-full mr-1"></span>
                    ) : (
                      <Navigation className="w-4 h-4" />
                    )}
                    <span>ดึงพิกัดจากตำแหน่งปัจจุบันของคุณ (Get Current Location)</span>
                  </button>

                  <div className="text-[10px] text-slate-400 self-center leading-relaxed flex items-center gap-1">
                    💡 <span>สแตนด์บาย ณ หน้าร้านของคุณ แล้วกดปุ่มดึงพิกัดเพื่อตั้งค่าอัตโนมัติได้อย่างรวดเร็ว</span>
                  </div>
                </div>

                <div className="bg-slate-50 rounded-2xl p-4 border border-slate-100 text-[11px] leading-relaxed text-slate-500 space-y-1">
                  <p className="font-bold text-slate-800">📌 คำอธิบายระบบการจำกัดระยะ:</p>
                  <p>• เมื่อระบบถูกเปิดใช้งาน พนักงานที่ทำการกด Clock-In หรือ Clock-Out จะต้องเปิดรับสัญญาณพิกัด GPS บนเบราว์เซอร์ด้วย</p>
                  <p>• ระบบจะคำนวณระยะทางจริงจาก ละติจูด/ลองจิจูด ปัจจุบันของพนักงาน เทียบกับพิกัดร้านค้าที่กรอกไว้</p>
                  <p>• หากระยะห่างเกินจำนวนเมตรที่ระบุ (เช่น <b>50 เมตร</b>) ระบบจะบล็อกการลงเวลาและแจ้งเตือนพนักงานให้เข้าใกล้ร้านทันที</p>
                </div>
              </div>
            )}
          </div>

          {/* Admin Passcode Card */}
          <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs">
            <h2 className="text-md font-bold text-slate-900 mb-1 flex items-center gap-1.5">
              <Lock className="w-5 h-5 text-indigo-600" />
              <span>ตั้งค่ารหัสผ่านผู้ดูแลระบบ (Admin Passcode)</span>
            </h2>
            <p className="text-xs text-slate-500 mb-6">รหัสผ่านสำหรับเข้าสู่โหมดผู้ดูแลระบบเพื่อทำการจัดการพนักงาน รายงานเงินเดือน และแก้ไขตารางงาน</p>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">รหัสผ่านสำหรับเปิดใช้งาน Admin Mode (แนะนำให้กำหนดเป็นตัวเลข 4-6 หลัก)</label>
              <input 
                type="text" 
                placeholder="ค่าเริ่มต้นคือ 9999"
                maxLength={10}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-slate-800 font-mono"
                value={settings.adminPin || "9999"}
                onChange={(e) => setSettings(prev => ({ ...prev, adminPin: e.target.value.replace(/[^0-9]/g, "") }))}
              />
              <p className="text-[10px] text-slate-400 mt-2">
                * เมื่ออยู่ในสถานะล็อค (Employee Mode) แท็บ Staff Management, Payroll & OT และ ตั้งค่าระบบ จะไม่ถูกแสดงให้พนักงานแก้ไขได้จนกว่าจะใส่รหัสผ่านนี้ได้ถูกต้อง
              </p>
            </div>
          </div>

          {/* Danger Zone: Wipe All Data */}
          <div className="bg-red-50/50 rounded-3xl p-6 border border-red-200/60 shadow-xs">
            <h2 className="text-md font-bold text-red-950 mb-1 flex items-center gap-1.5">
              <Trash2 className="w-5 h-5 text-red-600" />
              <span>เขตจัดการข้อมูลวิกฤต (Danger Zone)</span>
            </h2>
            <p className="text-xs text-red-700/80 mb-5">
              หากต้องการเริ่มใช้งานโปรแกรมใหม่แบบสะอาดหมดจด ไม่มีข้อมูลพนักงานหรือข้อมูลประวัติการสแตมป์เก่าเหลืออยู่ คุณสามารถทำการล้างข้อมูลทั้งหมดออกได้ทันที
            </p>
            <div>
              <button
                type="button"
                onClick={() => setShowClearDataModal(true)}
                className="bg-red-600 hover:bg-red-700 text-white font-bold text-xs py-3 px-5 rounded-2xl transition flex items-center justify-center gap-2 cursor-pointer shadow-xs active:scale-[0.98]"
              >
                <Trash2 className="w-4 h-4" />
                <span>ล้างข้อมูลทั้งหมดในโปรแกรม (เริ่มใช้งานใหม่)</span>
              </button>
              <p className="text-[10px] text-red-400 mt-2">
                * ข้อมูลทั้งหมดของบัญชี {getDisplayUser(user?.email)} จะถูกลบออกจากฐานข้อมูลระบบ Cloud Firestore ถาวร
              </p>
            </div>
          </div>

        </div>
      )}

         {/* EMPLOYEE CHANGE PIN MODAL */}
        {showChangePinModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-slate-100 text-center relative overflow-hidden animate-scaleUp">
              <div className="absolute top-0 inset-x-0 h-1.5 bg-indigo-600"></div>
              
              <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-4">
                <KeyRound className="w-7 h-7 animate-pulse" />
              </div>

              <h3 className="text-lg font-bold text-slate-900 mb-1">
                เปลี่ยนรหัสผ่านพนักงาน
              </h3>
              <p className="text-xs text-slate-500 mb-6">
                กำหนดรหัสผ่านใหม่ (รหัสตัวเลข 4 หลัก) สำหรับใช้บันทึกเวลาของคุณ
              </p>

              {changePinSuccess ? (
                <div className="bg-emerald-50 text-emerald-700 py-4 px-3 rounded-2xl border border-emerald-100 flex flex-col items-center gap-1.5 animate-fadeIn">
                  <Check className="w-6 h-6 text-emerald-600" />
                  <span className="font-bold text-sm">{changePinSuccess}</span>
                </div>
              ) : (
                <form onSubmit={handleVerifyAndChangePin} className="space-y-4">
                  <div className="text-left">
                    <label className="block text-xs font-semibold text-slate-600 mb-1">รหัสผ่านใหม่ (เลข 4 หลัก)</label>
                    <input
                      type="password"
                      placeholder="เช่น 1234"
                      maxLength={4}
                      className="w-full border border-slate-200 focus:border-indigo-500 rounded-xl px-4 py-2.5 text-center text-lg font-bold focus:outline-none font-mono tracking-widest bg-slate-50"
                      value={newPinInput}
                      onChange={(e) => setNewPinInput(e.target.value.replace(/[^0-9]/g, ""))}
                    />
                  </div>

                  <div className="text-left">
                    <label className="block text-xs font-semibold text-slate-600 mb-1">ยืนยันรหัสผ่านใหม่อีกครั้ง</label>
                    <input
                      type="password"
                      placeholder="ระบุตัวเลขเดิมอีกครั้ง"
                      maxLength={4}
                      className="w-full border border-slate-200 focus:border-indigo-500 rounded-xl px-4 py-2.5 text-center text-lg font-bold focus:outline-none font-mono tracking-widest bg-slate-50"
                      value={confirmNewPinInput}
                      onChange={(e) => setConfirmNewPinInput(e.target.value.replace(/[^0-9]/g, ""))}
                    />
                  </div>

                  {changePinError && (
                    <p className="text-xs text-red-600 mt-2 font-medium flex items-center justify-center gap-1 bg-red-50 py-1.5 px-3 rounded-lg border border-red-100">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{changePinError}</span>
                    </p>
                  )}

                  <div className="flex gap-2.5 pt-2">
                    <button
                      type="button"
                      className="flex-1 border border-slate-200 hover:bg-slate-50 text-slate-600 font-semibold py-2.5 rounded-xl text-xs transition cursor-pointer"
                      onClick={() => {
                        setShowChangePinModal(false);
                        setChangePinEmpId("");
                      }}
                    >
                      ยกเลิก
                    </button>
                    <button
                      type="submit"
                      className="flex-1 bg-slate-900 hover:bg-slate-800 text-white font-bold py-2.5 rounded-xl text-xs transition cursor-pointer"
                    >
                      บันทึกรหัสใหม่
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}

        {/* ADMIN UNLOCK ACCESS MODAL */}
        {showAdminUnlockModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-slate-100 text-center relative overflow-hidden animate-scaleUp">
              <div className="absolute top-0 inset-x-0 h-1.5 bg-indigo-600"></div>
              
              <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-4">
                <Lock className="w-7 h-7 animate-bounce" />
              </div>

              <h3 className="text-lg font-bold text-slate-900 mb-1">
                ระบบจัดการร้านค้า (Manager Mode)
              </h3>
              <p className="text-xs text-slate-500 mb-6">
                กรุณากรอกรหัสผ่านเพื่อเข้าสู่โหมดตั้งค่าและจัดการพนักงาน
              </p>

              <form onSubmit={handleVerifyAdminUnlock} className="space-y-4">
                <div>
                  <input
                    type="password"
                    placeholder="กรอกรหัสผ่าน"
                    autoFocus
                    maxLength={10}
                    className="w-full border-2 border-slate-200 focus:border-indigo-500 rounded-xl px-4 py-3 text-center text-lg font-bold focus:outline-none font-mono tracking-widest bg-slate-50"
                    value={adminUnlockInput}
                    onChange={(e) => setAdminUnlockInput(e.target.value.replace(/[^0-9]/g, ""))}
                  />
                  {adminUnlockError && (
                    <p className="text-xs text-red-600 mt-2 font-medium flex items-center justify-center gap-1 bg-red-50 py-1.5 px-3 rounded-lg border border-red-100">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{adminUnlockError}</span>
                    </p>
                  )}
                </div>

                <div className="flex gap-2.5 pt-2">
                  <button
                    type="button"
                    className="flex-1 border border-slate-200 hover:bg-slate-50 text-slate-600 font-semibold py-2.5 rounded-xl text-xs transition cursor-pointer"
                    onClick={() => {
                      setShowAdminUnlockModal(false);
                      setPendingTab(null);
                    }}
                  >
                    ยกเลิก / ปิด
                  </button>
                  <button
                    type="submit"
                    className="flex-1 bg-slate-900 hover:bg-slate-800 text-white font-bold py-2.5 rounded-xl text-xs transition cursor-pointer"
                  >
                    ยืนยัน / ปลดล็อค
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* EXIT EMPLOYEE MODE ACCESS MODAL */}
        {showExitEmployeeModeModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-slate-100 text-center relative overflow-hidden animate-scaleUp">
              <div className="absolute top-0 inset-x-0 h-1.5 bg-red-600"></div>
              
              <div className="w-14 h-14 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center mx-auto mb-4">
                <Lock className="w-7 h-7 animate-bounce" />
              </div>

              <h3 className="text-lg font-bold text-slate-900 mb-1">
                ออกจากโหมดพนักงาน (Exit Employee Mode)
              </h3>
              <p className="text-xs text-slate-500 mb-6">
                กรุณากรอกรหัสผ่านผู้ดูแลระบบ (Admin PIN) เพื่อดำเนินการต่อ
              </p>

              <form onSubmit={handleVerifyExitEmployeeMode} className="space-y-4">
                <div>
                  <input
                    type="password"
                    placeholder="กรอกรหัสผ่าน"
                    autoFocus
                    maxLength={10}
                    className="w-full border-2 border-slate-200 focus:border-red-500 rounded-xl px-4 py-3 text-center text-lg font-bold focus:outline-none font-mono tracking-widest bg-slate-50"
                    value={exitEmployeeModeInput}
                    onChange={(e) => setExitEmployeeModeInput(e.target.value.replace(/[^0-9]/g, ""))}
                  />
                  {exitEmployeeModeError && (
                    <p className="text-xs text-red-600 mt-2 font-medium flex items-center justify-center gap-1 bg-red-50 py-1.5 px-3 rounded-lg border border-red-100">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{exitEmployeeModeError}</span>
                    </p>
                  )}
                </div>

                <div className="flex gap-2.5 pt-2">
                  <button
                    type="button"
                    className="flex-1 border border-slate-200 hover:bg-slate-50 text-slate-600 font-semibold py-2.5 rounded-xl text-xs transition cursor-pointer"
                    onClick={() => {
                      setShowExitEmployeeModeModal(false);
                      setExitEmployeeModeInput("");
                      setExitEmployeeModeError(null);
                    }}
                  >
                    ยกเลิก / ปิด
                  </button>
                  <button
                    type="submit"
                    className="flex-1 bg-red-600 hover:bg-red-700 text-white font-bold py-2.5 rounded-xl text-xs transition cursor-pointer"
                  >
                    ยืนยัน / ปิดโหมด
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* CUSTOM CONFIRM CLEAR ALL DATA MODAL */}
        {showClearDataModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-100 text-center relative overflow-hidden animate-scaleUp">
              <div className="absolute top-0 inset-x-0 h-1.5 bg-red-600"></div>
              
              <div className="w-14 h-14 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center mx-auto mb-4">
                <Trash2 className="w-7 h-7 animate-pulse" />
              </div>

              <h3 className="text-lg font-bold text-slate-900 mb-2">
                ยืนยันการล้างข้อมูลทั้งหมด?
              </h3>
              
              <div className="text-xs text-slate-500 space-y-2 mb-6 text-left bg-slate-50 p-4 rounded-2xl border border-slate-100">
                <p className="font-bold text-red-600">⚠️ คำเตือนสำคัญมาก:</p>
                <p>• ข้อมูลพนักงานและประวัติตารางเวลาทั้งหมดของบัญชี <b className="text-slate-800">{getDisplayUser(user?.email)}</b> จะถูกลบออกถาวร</p>
                <p>• ประวัติการสแตมป์เข้า-ออกงาน รายวัน รายเดือน ทั้งหมดจะหายไปทันที</p>
                <p>• การตั้งค่าเวลาร้านและพิกัด GPS จะถูกรีเซ็ตกลับเป็นค่าเริ่มต้น</p>
                <p className="font-semibold text-slate-700">* การกระทำนี้ไม่สามารถย้อนคืนหรือกู้คืนได้ทุกกรณี</p>
              </div>

              <div className="flex gap-2.5">
                <button
                  type="button"
                  className="flex-1 border border-slate-200 hover:bg-slate-50 text-slate-600 font-semibold py-3 rounded-2xl text-xs transition cursor-pointer"
                  onClick={() => setShowClearDataModal(false)}
                >
                  ยกเลิก / ไม่ลบ
                </button>
                <button
                  type="button"
                  className="flex-1 bg-red-600 hover:bg-red-700 text-white font-bold py-3 rounded-2xl text-xs transition cursor-pointer shadow-xs shadow-red-900/10 active:scale-[0.98]"
                  onClick={async () => {
                    setShowClearDataModal(false);
                    await clearAllUserData();
                    setShowClearSuccessModal(true);
                  }}
                >
                  ยืนยันลบถาวร
                </button>
              </div>
            </div>
          </div>
        )}

        {/* CUSTOM CLEAR DATA SUCCESS MODAL */}
        {showClearSuccessModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-slate-100 text-center relative overflow-hidden animate-scaleUp">
              <div className="absolute top-0 inset-x-0 h-1.5 bg-emerald-500"></div>
              
              <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-4">
                <Check className="w-7 h-7" />
              </div>

              <h3 className="text-lg font-bold text-slate-900 mb-2">
                ล้างข้อมูลสำเร็จแล้ว!
              </h3>
              <p className="text-xs text-slate-500 mb-6 px-2">
                ระบบจัดการร้านค้าได้รับการรีเซ็ตเรียบร้อยแล้ว ทุกอย่างกลายเป็นระบบใหม่ที่สะอาดหมดจด พร้อมสำหรับการเริ่มเพิ่มพนักงานและบันทึกเวลาทำงานรอบใหม่ทันที
              </p>

              <button
                type="button"
                className="w-full bg-slate-950 hover:bg-slate-900 text-white font-bold py-3 rounded-2xl text-xs transition cursor-pointer"
                onClick={() => setShowClearSuccessModal(false)}
              >
                ตกลง / เริ่มต้นใช้งานใหม่
              </button>
            </div>
          </div>
        )}



      </main>
      </div>
    </div>
  );
}
