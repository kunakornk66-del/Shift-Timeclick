import { Employee, AttendanceRecord, GeneralSettings } from "./types";

/**
 * Calculates late minutes, work minutes, and OT minutes for a clock-in/out event.
 */
export function calculateAttendanceMinutes(
  clockInTime: string, // "HH:mm" or "HH:mm:ss"
  clockOutTime: string | null, // "HH:mm" or "HH:mm:ss"
  settings: GeneralSettings,
  employee: Employee
) {
  const result = {
    workMinutes: 0,
    otMinutes: 0,
    lateMinutes: 0,
    deductions: 0,
    status: "present" as AttendanceRecord["status"],
  };

  // 1. Parsing Times
  const parseTimeToMinutes = (timeStr: string) => {
    const parts = timeStr.split(":");
    return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
  };

  const inMin = parseTimeToMinutes(clockInTime);
  const startMin = parseTimeToMinutes(settings.workStartTime);
  const endMin = parseTimeToMinutes(settings.workEndTime);

  const breakStartMin = parseTimeToMinutes(settings.breakStartTime);
  const breakEndMin = parseTimeToMinutes(settings.breakEndTime);
  const breakDuration = Math.max(0, breakEndMin - breakStartMin);

  // 2. Calculate Lateness
  // Late is calculated based on workStartTime + gracePeriodMinutes
  if (inMin > startMin + settings.gracePeriodMinutes) {
    result.lateMinutes = inMin - startMin;
    result.status = "late";
    result.deductions = settings.enableLateDeduction !== false ? (result.lateMinutes * employee.lateDeductionPerMinute) : 0;
  }

  // 3. Calculate Work Minutes & OT if clocked out
  if (clockOutTime) {
    const outMin = parseTimeToMinutes(clockOutTime);
    
    // Core working duration
    const totalMinutesAtWork = outMin - inMin;
    
    // Subtract break time if the stay covers the break
    let actualBreak = 0;
    if (inMin < breakEndMin && outMin > breakStartMin) {
      const overlapStart = Math.max(inMin, breakStartMin);
      const overlapEnd = Math.min(outMin, breakEndMin);
      actualBreak = Math.max(0, overlapEnd - overlapStart);
    }
    
    result.workMinutes = Math.max(0, totalMinutesAtWork - actualBreak);

    // Calculate OT (any minutes worked past standard end time)
    if (settings.enableOT !== false && outMin > endMin) {
      result.otMinutes = outMin - endMin;
    }
  }

  return result;
}

/**
 * Computes monthly payroll statistics for an employee given their attendance records.
 */
export function calculateEmployeeMonthlyPayroll(
  employee: Employee,
  records: AttendanceRecord[],
  year: number,
  month: number, // 1-indexed (1 = Jan, 12 = Dec)
  settings: GeneralSettings
) {
  // Filter records for this employee and selected year/month
  const monthStr = month.toString().padStart(2, "0");
  const prefix = `${year}-${monthStr}`;
  const empRecords = records.filter(
    (r) => r.employeeId === employee.id && r.date.startsWith(prefix)
  );

  const presentDays = empRecords.filter(
    (r) => r.status === "present" || r.status === "late" || r.status === "half_day"
  ).length;

  const lateDays = empRecords.filter((r) => r.status === "late").length;
  const absentDays = empRecords.filter((r) => r.status === "absent").length;
  
  const sickLeaveDays = empRecords.filter((r) => r.status === "sick_leave").length;
  const personalLeaveDays = empRecords.filter((r) => r.status === "personal_leave").length;
  const vacationLeaveDays = empRecords.filter((r) => r.status === "vacation_leave").length;
  const totalLeavesThisMonth = sickLeaveDays + personalLeaveDays + vacationLeaveDays;

  // Yearly statistics for the selected year
  const yearPrefix = `${year}-`;
  const empRecordsYear = records.filter(
    (r) => r.employeeId === employee.id && r.date.startsWith(yearPrefix)
  );

  const absentDaysYear = empRecordsYear.filter((r) => r.status === "absent").length;
  const sickLeaveDaysYear = empRecordsYear.filter((r) => r.status === "sick_leave").length;
  const personalLeaveDaysYear = empRecordsYear.filter((r) => r.status === "personal_leave").length;
  const vacationLeaveDaysYear = empRecordsYear.filter((r) => r.status === "vacation_leave").length;
  const totalLeavesYear = sickLeaveDaysYear + personalLeaveDaysYear + vacationLeaveDaysYear;

  // Exceeded absences calculations (Monthly and Yearly limits)
  const maxAbsMonth = settings.maxAbsencesPerMonth ?? 999;
  const maxAbsYear = settings.maxAbsencesPerYear ?? 999;

  const exceededAbsenceMonth = Math.max(0, absentDays - maxAbsMonth);
  const exceededAbsenceYearThisMonth = Math.max(0, Math.min(absentDays, absentDaysYear - maxAbsYear));
  
  const exceededAbsenceDaysThisMonth = Math.max(exceededAbsenceMonth, exceededAbsenceYearThisMonth);
  const exceededAbsenceDeduction = exceededAbsenceDaysThisMonth * (settings.exceededAbsenceDeductionPerDay ?? 0);

  // Leave configurations: default Sick/Vacation as paid (no deduction), Personal as unpaid (deduction)
  const isDeductSick = settings.deductSickLeave === true;
  const isDeductPersonal = settings.deductPersonalLeave !== false;
  const isDeductVacation = settings.deductVacationLeave === true;

  // Specific leave limits (Yearly)
  const maxSickYear = settings.maxSickLeavePerYear ?? 999;
  const maxPersYear = settings.maxPersonalLeavePerYear ?? 999;
  const maxVacYear = settings.maxVacationLeavePerYear ?? 999;

  const exceededSickYearThisMonth = Math.max(0, Math.min(sickLeaveDays, sickLeaveDaysYear - maxSickYear));
  const exceededPersYearThisMonth = Math.max(0, Math.min(personalLeaveDays, personalLeaveDaysYear - maxPersYear));
  const exceededVacYearThisMonth = Math.max(0, Math.min(vacationLeaveDays, vacationLeaveDaysYear - maxVacYear));

  // Leaves treated as unpaid due to exceeding limits or by settings configuration
  const unpaidSickLeaveDays = isDeductSick ? sickLeaveDays : exceededSickYearThisMonth;
  const unpaidPersonalLeaveDays = isDeductPersonal ? personalLeaveDays : exceededPersYearThisMonth;
  const unpaidVacationLeaveDays = isDeductVacation ? vacationLeaveDays : exceededVacYearThisMonth;

  let totalUnpaidLeaveDays = unpaidSickLeaveDays + unpaidPersonalLeaveDays + unpaidVacationLeaveDays;

  // General leave limits (Monthly / Yearly total leaves)
  const maxLeavesMonth = settings.maxLeavesPerMonth ?? 999;
  const maxLeavesYear = settings.maxLeavesPerYear ?? 999;

  const exceededLeavesMonth = Math.max(0, totalLeavesThisMonth - maxLeavesMonth);
  const exceededLeavesYearThisMonth = Math.max(0, Math.min(totalLeavesThisMonth, totalLeavesYear - maxLeavesYear));
  const exceededTotalLeavesThisMonth = Math.max(exceededLeavesMonth, exceededLeavesYearThisMonth);

  // Apply general limits if they are more restrictive
  totalUnpaidLeaveDays = Math.max(totalUnpaidLeaveDays, exceededTotalLeavesThisMonth);
  totalUnpaidLeaveDays = Math.min(totalUnpaidLeaveDays, totalLeavesThisMonth);

  const totalLateMinutes = empRecords.reduce((sum, r) => sum + r.lateMinutes, 0);
  const totalOtMinutes = settings.enableOT !== false ? empRecords.reduce((sum, r) => sum + r.otMinutes, 0) : 0;
  const lateDeduction = settings.enableLateDeduction !== false ? empRecords.filter((r) => r.status === "late").reduce((sum, r) => sum + r.deductions, 0) : 0;

  let absentDeduction = 0;
  if (employee.salaryType === "monthly") {
    absentDeduction = (absentDays + totalUnpaidLeaveDays) * employee.absentDeductionPerDay;
  }

  // Base income
  let baseEarnings = 0;
  if (employee.salaryType === "monthly") {
    baseEarnings = employee.baseSalary;
  } else {
    // daily workers get paid per present day + paid leave days
    const totalPaidDays = Math.max(0, presentDays + (totalLeavesThisMonth - totalUnpaidLeaveDays));
    baseEarnings = totalPaidDays * employee.baseSalary;
  }

  // OT Earned
  const otHours = totalOtMinutes / 60;
  const otEarnings = settings.enableOT !== false ? Math.round(otHours * employee.otRatePerHour) : 0;

  // Total deductions (includes regular late/absence deductions + exceeded absence penalty)
  const totalDeductions = Math.round(lateDeduction + absentDeduction + exceededAbsenceDeduction);

  // Net wage
  const netSalary = Math.round(baseEarnings + otEarnings - totalDeductions);

  return {
    employeeId: employee.id,
    employeeName: employee.name,
    role: employee.role,
    salaryType: employee.salaryType,
    baseSalary: employee.baseSalary,
    presentDays,
    lateDays,
    absentDays,
    sickLeaveDays,
    personalLeaveDays,
    vacationLeaveDays,
    totalLateMinutes,
    totalOtMinutes,
    otHours: Number(otHours.toFixed(1)),
    otEarnings,
    lateDeduction,
    absentDeduction,
    totalDeductions,
    baseEarnings,
    netSalary,
    recordsInMonth: empRecords,
    
    // New fields returned for extended reporting
    absentDaysYear,
    sickLeaveDaysYear,
    personalLeaveDaysYear,
    vacationLeaveDaysYear,
    totalLeavesThisMonth,
    totalLeavesYear,
    exceededAbsenceDaysThisMonth,
    exceededAbsenceDeduction,
    totalUnpaidLeaveDays,
    exceededTotalLeavesThisMonth,
  };
}

/**
 * Downloads a list of employee payroll data as an Excel-compatible CSV file.
 * Includes UTF-8 BOM to prevent Thai garbled characters in Excel.
 */
export function exportToCSV(
  payrollData: Array<ReturnType<typeof calculateEmployeeMonthlyPayroll>>,
  year: number,
  month: number,
  storeName: string
) {
  const monthNamesThai = [
    "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
    "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"
  ];
  
  const selectedMonthText = monthNamesThai[month - 1] || month;
  const fileName = `รายงานเงินเดือน_${storeName.replace(/\s+/g, "_")}_${selectedMonthText}_${year + 543}.csv`;

  // 1. Define rows
  const headers = [
    "รหัสพนักงาน",
    "ชื่อ-นามสกุล",
    "ตำแหน่ง",
    "รูปแบบค่าจ้าง",
    "อัตราพื้นฐาน",
    "วันทำงานปกติ (วัน)",
    "วันมาสาย (วัน)",
    "วันขาดงาน (วัน)",
    "ลาป่วย (วัน)",
    "ลากิจ (วัน)",
    "ลาพักร้อน (วัน)",
    "ชั่วโมงโอทีรวม (ชั่วโมง)",
    "รายได้หลัก (บาท)",
    "ค่าโอทีสะสม (บาท)",
    "หักมาสาย (บาท)",
    "หักขาดงาน/ลากิจอื่นๆ (บาท)",
    "หักเงินรวมทั้งหมด (บาท)",
    "สุทธิที่ได้รับ (บาท)"
  ];

  const rows = [
    [`รายงานสรุปชั่วโมงงานและเงินประจำเดือน ${selectedMonthText} พ.ศ. ${year + 543}`],
    [`ชื่อร้าน: ${storeName}`],
    [],
    headers
  ];

  payrollData.forEach((p) => {
    rows.push([
      p.employeeId,
      p.employeeName,
      p.role,
      p.salaryType === "monthly" ? "รายเดือน" : "รายวัน",
      p.baseSalary.toString(),
      p.presentDays.toString(),
      p.lateDays.toString(),
      p.absentDays.toString(),
      p.sickLeaveDays.toString(),
      p.personalLeaveDays.toString(),
      p.vacationLeaveDays.toString(),
      p.otHours.toString(),
      p.baseEarnings.toString(),
      p.otEarnings.toString(),
      p.lateDeduction.toString(),
      p.absentDeduction.toString(),
      p.totalDeductions.toString(),
      p.netSalary.toString()
    ]);
  });

  // Construct CSV String
  // Use semicolon (;) or comma (,) but escape commas/quotes properly
  const csvContent = rows
    .map((row) =>
      row
        .map((val) => {
          const cleanVal = val.replace(/"/g, '""');
          return `"${cleanVal}"`;
        })
        .join(",")
    )
    .join("\n");

  // UTF-8 BOM prefix
  const BOM = "\uFEFF";
  const blob = new Blob([BOM + csvContent], { type: "text/csv;charset=utf-8;" });
  
  // Link extraction for browser downloads
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.setAttribute("href", url);
  link.setAttribute("download", fileName);
  link.style.visibility = "hidden";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Calculates the distance between two sets of GPS coordinates in meters.
 * Uses the Haversine formula.
 */
export function calculateDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000; // Radius of the earth in meters
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const distance = R * c;
  return Math.round(distance * 10) / 10; // Round to 1 decimal place
}

/**
 * Calculates work experience/tenure in years, months, and days.
 */
export function calculateTenure(startDateStr: string): { years: number; months: number; days: number; text: string } {
  if (!startDateStr) return { years: 0, months: 0, days: 0, text: "-" };
  const start = new Date(startDateStr);
  const end = new Date(); // current local date
  
  if (isNaN(start.getTime())) {
    return { years: 0, months: 0, days: 0, text: "-" };
  }
  
  let years = end.getFullYear() - start.getFullYear();
  let months = end.getMonth() - start.getMonth();
  let days = end.getDate() - start.getDate();
  
  if (days < 0) {
    months -= 1;
    const prevMonth = new Date(end.getFullYear(), end.getMonth(), 0);
    days += prevMonth.getDate();
  }
  
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  
  if (years < 0) {
    return { years: 0, months: 0, days: 0, text: "เพิ่งเริ่มงาน" };
  }

  const parts: string[] = [];
  if (years > 0) parts.push(`${years} ปี`);
  if (months > 0) parts.push(`${months} เดือน`);
  if (days > 0 || parts.length === 0) parts.push(`${days} วัน`);

  return {
    years,
    months,
    days,
    text: parts.join(" ")
  };
}


