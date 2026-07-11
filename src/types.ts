export type SalaryType = "monthly" | "daily";

export interface Employee {
  id: string;
  name: string;
  role: string;
  pin: string; // 4-digit PIN for clocking in/out
  salaryType: SalaryType;
  baseSalary: number; // monthly salary (e.g., 15000) or daily rate (e.g., 400)
  otRatePerHour: number; // hourly OT pay (e.g., 120 or 1.5x)
  lateDeductionPerMinute: number; // penalty per minute late (e.g., 2 Baht)
  absentDeductionPerDay: number; // deduction for missing a workday (e.g., 500 Baht)
  workDays: number[]; // days of week worked, where 0=Sunday, 1=Monday,..., 6=Saturday
  isActive: boolean;
  avatarColor: string; // Tailwind bg color class
  createdAt: string;
  startDate?: string; // Date of joining/hire in YYYY-MM-DD format
  photoUrl?: string; // Employee profile photo (Base64 string or URL)
}

export interface AttendanceRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  date: string; // YYYY-MM-DD
  clockIn: string | null; // HH:mm:ss or ISO string
  clockOut: string | null; // HH:mm:ss or ISO string
  status: "present" | "late" | "absent" | "half_day" | "rest_day" | "sick_leave" | "personal_leave" | "vacation_leave";
  workMinutes: number; // Actual work minutes (excluding rest break)
  otMinutes: number;   // Calculated OT minutes
  lateMinutes: number; // Minutes spent late
  deductions: number;  // Fines for lateness/absence calculated
  expectedWorkHours: number; // Standard working hours for that day (e.g. 8)
  notes?: string;
  isManuallyEdited?: boolean;
}

export interface GeneralSettings {
  storeName: string;
  workStartTime: string; // e.g. "08:30"
  workEndTime: string;   // e.g. "17:30"
  breakStartTime: string; // e.g. "12:00"
  breakEndTime: string;   // e.g. "13:00"
  lineNotifyToken: string;
  enableLineNotifications: boolean;
  gracePeriodMinutes: number; // standard: e.g. 5 or 10 min late allowed before fine
  adminPin?: string; // Admin passcode to unlock manager features
  enableLateDeduction: boolean; // whether to deduct money for being late
  enableOT: boolean; // whether to calculate and support overtime
  enableGPS?: boolean; // whether to restrict stamping to a geolocation
  gpsLat?: number; // work latitude coordinate
  gpsLng?: number; // work longitude coordinate
  gpsRadius?: number; // radius in meters
  deductSickLeave?: boolean; // whether to deduct money for sick leave
  deductPersonalLeave?: boolean; // whether to deduct money for personal leave
  deductVacationLeave?: boolean; // whether to deduct money for vacation leave
  
  // New settings requested by the user
  maxAbsencesPerMonth?: number; // ขาดได้กี่วันต่อเดือน
  maxAbsencesPerYear?: number;  // ขาดได้กี่วันต่อปี
  maxLeavesPerMonth?: number;   // ลาได้กี่วันต่อเดือน
  maxLeavesPerYear?: number;    // ลาได้กี่วันต่อปี
  
  maxPersonalLeavePerYear?: number; // ลากิจได้กี่วันต่อปี
  maxSickLeavePerYear?: number;     // ลาป่วยได้กี่วันต่อปี
  maxVacationLeavePerYear?: number; // ลาพักร้อนได้กี่วันต่อปี
  
  exceededAbsenceDeductionPerDay?: number; // หักเงินกี่บาทเมื่อขาดเกินที่กำหนด
  connectionCode?: string; // รหัสเชื่อมต่อพนักงาน (ที่ไม่เกี่ยวกับ username ของร้าน)
}
