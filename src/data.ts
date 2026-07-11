import { Employee, AttendanceRecord, GeneralSettings } from "./types";

export const DEFAULT_SETTINGS: GeneralSettings = {
  storeName: "ร้านสะดวกซื้อมีดี มินิมาร์ท (Meedee Minimart)",
  workStartTime: "08:30",
  workEndTime: "17:30",
  breakStartTime: "12:00",
  breakEndTime: "13:00",
  lineNotifyToken: "", // To be set by user
  enableLineNotifications: false,
  gracePeriodMinutes: 5, // 5 minute grace period
  adminPin: "9999", // Default Admin PIN
  enableLateDeduction: true,
  enableOT: true,
  enableGPS: false,
  gpsLat: 13.7563,
  gpsLng: 100.5018,
  gpsRadius: 50,
  deductSickLeave: false,
  deductPersonalLeave: true,
  deductVacationLeave: false,
  maxAbsencesPerMonth: 1,
  maxAbsencesPerYear: 10,
  maxLeavesPerMonth: 3,
  maxLeavesPerYear: 30,
  maxPersonalLeavePerYear: 6,
  maxSickLeavePerYear: 30,
  maxVacationLeavePerYear: 6,
  exceededAbsenceDeductionPerDay: 500,
};

export const MOCK_EMPLOYEES: Employee[] = [
  {
    id: "emp-1",
    name: "สมชาย แสนดี (Somchai Saendee)",
    role: "ผู้จัดการร้าน",
    pin: "1111",
    salaryType: "monthly",
    baseSalary: 23000,
    otRatePerHour: 150,
    lateDeductionPerMinute: 3,
    absentDeductionPerDay: 750,
    workDays: [1, 2, 3, 4, 5, 6], // Mon-Sat
    isActive: true,
    avatarColor: "bg-blue-600",
    createdAt: "2026-01-10T08:00:00Z",
    startDate: "2026-01-10",
  },
  {
    id: "emp-2",
    name: "วิภาดา รักเรียน (Wipada Rakrian)",
    role: "พนักงานแคชเชียร์",
    pin: "2222",
    salaryType: "daily",
    baseSalary: 450,
    otRatePerHour: 90,
    lateDeductionPerMinute: 2,
    absentDeductionPerDay: 450,
    workDays: [1, 2, 3, 4, 5], // Mon-Fri
    isActive: true,
    avatarColor: "bg-emerald-600",
    createdAt: "2026-02-15T08:00:00Z",
    startDate: "2026-02-15",
  },
  {
    id: "emp-3",
    name: "อานนท์ ใจดี (Anon Jaidee)",
    role: "พนักงานบริการ/ขายสินค้า",
    pin: "3333",
    salaryType: "daily",
    baseSalary: 400,
    otRatePerHour: 80,
    lateDeductionPerMinute: 2,
    absentDeductionPerDay: 400,
    workDays: [1, 2, 3, 4, 5, 6], // Mon-Sat
    isActive: true,
    avatarColor: "bg-amber-600",
    createdAt: "2026-03-01T08:00:00Z",
    startDate: "2026-03-01",
  },
  {
    id: "emp-4",
    name: "กัญญา สมบัติ (Kanya Sombat)",
    role: "พนักงานจัดสต็อกสินค้า",
    pin: "4444",
    salaryType: "monthly",
    baseSalary: 14500,
    otRatePerHour: 100,
    lateDeductionPerMinute: 2,
    absentDeductionPerDay: 500,
    workDays: [1, 2, 3, 4, 5], // Mon-Fri
    isActive: true,
    avatarColor: "bg-pink-600",
    createdAt: "2026-04-12T08:00:00Z",
    startDate: "2026-04-12",
  },
];

// Generate attendance records for June 1st to June 9th 2026 (based on current time: June 10 2026)
export const generateMockAttendance = (): AttendanceRecord[] => {
  const records: AttendanceRecord[] = [];
  const employees = MOCK_EMPLOYEES;
  
  // Dates to generate: June 1 to June 9, 2026
  const activeDates = [
    "2026-06-01",
    "2026-06-02",
    "2026-06-03",
    "2026-06-04",
    "2026-06-05",
    "2026-06-06",
    "2026-06-08",
    "2026-06-09",
  ];

  activeDates.forEach((dateString) => {
    const dayOfWeek = new Date(dateString).getDay(); // 0 is Sun, 1 is Mon etc.

    employees.forEach((emp) => {
      // Check if employee is scheduled to work on this weekday
      const isScheduled = emp.workDays.includes(dayOfWeek);
      if (!isScheduled) return;

      // Decide if we simulate: Perfect / Late / Absent / Holiday
      let clockIn: string | null = null;
      let clockOut: string | null = null;
      let status: "present" | "late" | "absent" | "half_day" | "rest_day" = "present";
      let workMinutes = 0;
      let otMinutes = 0;
      let lateMinutes = 0;
      let deductions = 0;

      // Seed-like predictability based on employee name length & date character
      const dayFactor = parseInt(dateString.slice(-1)) || 1;
      const nameFactor = emp.name.length;
      const randomValue = (dayFactor * nameFactor) % 10;

      if (randomValue === 0 && emp.id !== "emp-1") {
        // Simulated absence
        status = "absent";
        deductions = emp.absentDeductionPerDay;
      } else {
        // Simulated working day
        let hourIn = 8;
        let minuteIn = 20 + (randomValue % 15); // ranges from 20 to 34

        // Wipada (emp-2) is late once
        if (emp.id === "emp-2" && dayFactor === 3) {
          hourIn = 8;
          minuteIn = 48; // Late by 18 minutes (grace is 5)
        }
        
        // Kanya (emp-4) is late once
        if (emp.id === "emp-4" && dayFactor === 5) {
          hourIn = 9;
          minuteIn = 0; // Late by 30 mins
        }

        const clockInStr = `${hourIn.toString().padStart(2, "0")}:${minuteIn.toString().padStart(2, "0")}:00`;
        clockIn = clockInStr;

        // Calculate late minutes
        const actualInMin = hourIn * 60 + minuteIn;
        const targetInMin = 8 * 60 + 30; // 08:30 standard start
        if (actualInMin > targetInMin + DEFAULT_SETTINGS.gracePeriodMinutes) {
          lateMinutes = actualInMin - targetInMin;
          status = "late";
          deductions = lateMinutes * emp.lateDeductionPerMinute;
        }

        // Out times: Standard checkout is 17:30
        let hourOut = 17;
        let minuteOut = 30 + (randomValue % 3 === 0 ? (randomValue * 10) : 0); // Some OT
        
        // Somchai (emp-1) has consistent OT
        if (emp.id === "emp-1") {
          hourOut = 18;
          minuteOut = 15; // 45 mins OT
        }

        const clockOutStr = `${hourOut.toString().padStart(2, "0")}:${minuteOut.toString().padStart(2, "0")}:00`;
        clockOut = clockOutStr;

        // Calculate work and OT minutes
        const actualOutMin = hourOut * 60 + minuteOut;
        const targetOutMin = 17 * 60 + 30; // 17:30 standard end
        
        // Break duration: standard 60 minutes (12:00 to 13:00)
        const breakDuration = 60;
        
        const totalMinutesAtWork = actualOutMin - actualInMin;
        workMinutes = Math.max(0, totalMinutesAtWork - breakDuration);

        if (actualOutMin > targetOutMin) {
          otMinutes = actualOutMin - targetOutMin;
        }
      }

      records.push({
        id: `rec-${emp.id}-${dateString}`,
        employeeId: emp.id,
        employeeName: emp.name.split(" ")[0], // Use first name for logs
        date: dateString,
        clockIn,
        clockOut,
        status,
        workMinutes,
        otMinutes,
        lateMinutes,
        deductions,
        expectedWorkHours: 8,
      });
    });
  });

  return records;
};
