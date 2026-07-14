import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { GeneralSettings } from "./types";

// Helper to convert array buffer to base64
function arrayBufferToBase64(buffer: ArrayBuffer): string {
  let binary = "";
  const bytes = new Uint8Array(buffer);
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
}

const THAI_MONTHS = [
  "",
  "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
  "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"
];

export async function generateMonthlyPDFReport(
  payrollData: any[],
  year: number,
  month: number,
  settings: GeneralSettings,
  onProgress?: (status: string) => void
) {
  try {
    if (onProgress) onProgress("กำลังดาวน์โหลดฟอนต์ภาษาไทยสำหรับ PDF...");

    // 1. Fetch Thai fonts (Sarabun Regular and Bold) from jsDelivr Google Fonts mirror
    const fontRegularUrl = "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/sarabun/Sarabun-Regular.ttf";
    const fontBoldUrl = "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/sarabun/Sarabun-Bold.ttf";

    let regularBase64 = "";
    let boldBase64 = "";

    try {
      const [regRes, boldRes] = await Promise.all([
        fetch(fontRegularUrl),
        fetch(fontBoldUrl)
      ]);

      if (!regRes.ok || !boldRes.ok) {
        throw new Error("HTTP failure loading fonts");
      }

      const [regArr, boldArr] = await Promise.all([
        regRes.arrayBuffer(),
        boldRes.arrayBuffer()
      ]);

      regularBase64 = arrayBufferToBase64(regArr);
      boldBase64 = arrayBufferToBase64(boldArr);
    } catch (fontErr) {
      console.warn("Could not download Sarabun fonts, falling back to standard Helvetica. Thai text might not render.", fontErr);
    }

    if (onProgress) onProgress("กำลังจัดเตรียมโครงสร้างเอกสาร PDF...");

    // 2. Initialize jsPDF
    const doc = new jsPDF({
      orientation: "portrait",
      unit: "mm",
      format: "a4"
    });

    // 3. Register fonts if loaded
    if (regularBase64 && boldBase64) {
      doc.addFileToVFS("Sarabun-Regular.ttf", regularBase64);
      doc.addFont("Sarabun-Regular.ttf", "Sarabun", "normal");

      doc.addFileToVFS("Sarabun-Bold.ttf", boldBase64);
      doc.addFont("Sarabun-Bold.ttf", "Sarabun", "bold");

      doc.setFont("Sarabun", "normal");
    } else {
      doc.setFont("helvetica", "normal");
    }

    const thaiMonth = THAI_MONTHS[month] || `เดือนที่ ${month}`;
    const thaiYear = year + 543; // Convert to Thai Buddhist Era
    const storeName = settings.storeName || "ร้านค้า";

    // Setup colors
    const primaryColor: [number, number, number] = [79, 70, 229]; // Indigo-600
    const secondaryColor: [number, number, number] = [71, 85, 105]; // Slate-600
    const textColor: [number, number, number] = [30, 41, 59]; // Slate-800

    // Print Header
    doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);
    doc.setFont("Sarabun", "bold");
    doc.setFontSize(22);
    doc.text(storeName, 14, 20);

    doc.setTextColor(secondaryColor[0], secondaryColor[1], secondaryColor[2]);
    doc.setFontSize(14);
    doc.text(`รายงานสรุปการทำงานและเงินเดือนรายเดือน`, 14, 28);
    
    doc.setFont("Sarabun", "normal");
    doc.setFontSize(10);
    doc.text(`ประจำเดือน: ${thaiMonth} พ.ศ. ${thaiYear} (ค.ศ. ${year})`, 14, 34);

    const now = new Date();
    const formattedDate = `${now.getDate()} ${THAI_MONTHS[now.getMonth() + 1]} ${now.getFullYear() + 543} เวลา ${now.getHours().toString().padStart(2, "0")}:${now.getMinutes().toString().padStart(2, "0")} น.`;
    doc.text(`ออกรายงาน ณ วันที่: ${formattedDate}`, 14, 39);

    // Draw horizontal line
    doc.setDrawColor(226, 232, 240); // slate-200
    doc.setLineWidth(0.5);
    doc.line(14, 43, 196, 43);

    // Store summary statistics calculations
    const summaryTotalSalaryBudget = payrollData.reduce((sum, p) => sum + p.netSalary, 0);
    const summaryTotalOtPay = payrollData.reduce((sum, p) => sum + p.otEarnings, 0);
    const summaryTotalFines = payrollData.reduce((sum, p) => sum + p.totalDeductions, 0);
    const summaryTotalOTHours = payrollData.reduce((sum, p) => sum + p.otHours, 0);
    const totalLateCount = payrollData.reduce((sum, p) => sum + p.lateDays, 0);
    const totalLeavesCount = payrollData.reduce((sum, p) => sum + p.totalLeavesThisMonth, 0);

    // Draw Metrics Grid Boxes
    // Grid 1: Total Salary Budget
    doc.setFillColor(248, 250, 252); // slate-50
    doc.roundedRect(14, 48, 42, 22, 3, 3, "F");
    doc.setFont("Sarabun", "bold");
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139); // slate-500
    doc.text("งบรายจ่ายพนักงานสุทธิ", 17, 54);
    doc.setFontSize(11);
    doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);
    doc.text(`${summaryTotalSalaryBudget.toLocaleString()} บาท`, 17, 63);

    // Grid 2: Total OT Pay (If OT enabled)
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(60, 48, 42, 22, 3, 3, "F");
    doc.setFont("Sarabun", "bold");
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text("ยอดสะสมโอทีทั้งหมด", 63, 54);
    doc.setFontSize(11);
    if (settings.enableOT !== false) {
      doc.setTextColor(180, 83, 9); // amber-700
      doc.text(`${summaryTotalOtPay.toLocaleString()} บาท (${summaryTotalOTHours} ชม.)`, 63, 63);
    } else {
      doc.setTextColor(148, 163, 184); // slate-400
      doc.text("ไม่ได้เปิดใช้งาน", 63, 63);
    }

    // Grid 3: Late Count
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(106, 48, 42, 22, 3, 3, "F");
    doc.setFont("Sarabun", "bold");
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text("จำนวนการเข้างานสาย", 109, 54);
    doc.setFontSize(11);
    doc.setTextColor(220, 38, 38); // red-600
    doc.text(`${totalLateCount} ครั้ง`, 109, 63);

    // Grid 4: Total Leaves
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(152, 48, 44, 22, 3, 3, "F");
    doc.setFont("Sarabun", "bold");
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text("จำนวนการลาหยุดรวม", 155, 54);
    doc.setFontSize(11);
    doc.setTextColor(13, 148, 136); // teal-600
    doc.text(`${totalLeavesCount} วัน`, 155, 63);

    if (onProgress) onProgress("กำลังสร้างตารางรายรับ-เงินเดือนสุทธิ...");

    // 4. Generate Main Payroll Table
    const mainTableHeaders = [
      ["ลำดับ", "ชื่อพนักงาน", "ประเภท", "วันคุม/ต้องมา", "สาย", ...(settings.enableOT !== false ? ["โอที (ชม.)"] : []), "รายจ่ายพื้นฐาน", "เงินหักทั้งหมด", "ยอดรับสุทธิ"]
    ];

    const mainTableRows = payrollData.map((p, index) => [
      (index + 1).toString(),
      p.employeeName,
      p.salaryType === "monthly" ? "รายเดือน" : "รายวัน",
      `${p.presentDays} / ${p.presentDays + p.absentDays} วัน`,
      p.lateDays > 0 ? `${p.lateDays} ครั้ง` : "0",
      ...(settings.enableOT !== false ? [`${p.otHours} ชม.`] : []),
      `${p.baseEarnings.toLocaleString()} บ.`,
      p.totalDeductions > 0 ? `-${p.totalDeductions.toLocaleString()} บ.` : "0 บ.",
      `${p.netSalary.toLocaleString()} บ.`
    ]);

    autoTable(doc, {
      startY: 78,
      head: mainTableHeaders,
      body: mainTableRows,
      theme: "striped",
      styles: {
        font: regularBase64 ? "Sarabun" : "helvetica",
        fontSize: 9,
        cellPadding: 3,
        textColor: textColor,
        valign: "middle"
      },
      headStyles: {
        font: regularBase64 ? "Sarabun" : "helvetica",
        fontStyle: "bold",
        fillColor: primaryColor,
        textColor: [255, 255, 255],
        fontSize: 9,
        halign: "center"
      },
      columnStyles: {
        0: { halign: "center", cellWidth: 10 },
        1: { fontStyle: "bold", cellWidth: 35 },
        2: { halign: "center", cellWidth: 15 },
        3: { halign: "center" },
        4: { halign: "center" },
        5: { halign: "center" },
        6: { halign: "right" },
        7: { halign: "right", textColor: [220, 38, 38] },
        8: { halign: "right", fontStyle: "bold", textColor: primaryColor }
      },
      didDrawPage: (data) => {
        // Footer on every page
        doc.setFont("Sarabun", "normal");
        doc.setFontSize(8);
        doc.setTextColor(148, 163, 184); // slate-400
        const pageCount = doc.getNumberOfPages();
        doc.text(`หน้า ${pageCount}`, 196, 287, { align: "right" });
        doc.text(`เอกสารสรุปรายเดือนอย่างเป็นทางการ - ShiftMaster`, 14, 287);
      }
    });

    if (onProgress) onProgress("กำลังสร้างตารางรายละเอียดการลา...");

    // 5. Generate Attendance & Leave Statistics Table (Page 2)
    doc.addPage();
    
    // Add title for Page 2
    doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);
    doc.setFont("Sarabun", "bold");
    doc.setFontSize(14);
    doc.text("สถิติการมาทำงานและการลาสะสมรายบุคคล", 14, 20);
    doc.setFont("Sarabun", "normal");
    doc.setFontSize(9);
    doc.setTextColor(secondaryColor[0], secondaryColor[1], secondaryColor[2]);
    doc.text("สรุปการมาสาย ขาดงาน และโควตาการลาคงเหลือของผู้ใช้บริการ", 14, 25);

    // Draw horizontal line
    doc.setDrawColor(226, 232, 240);
    doc.line(14, 28, 196, 28);

    const leaveTableHeaders = [
      ["ลำดับ", "ชื่อพนักงาน", "วันเข้างาน", "สาย (นาทีสะสม)", "ขาดงาน", "ลาป่วย", "ลากิจ", "ลาพักร้อน", "รวมลากิจ/ป่วย/พักร้อน"]
    ];

    const leaveTableRows = payrollData.map((p, index) => {
      const maxSick = settings.maxSickLeavePerYear ?? 30;
      const maxPersonal = settings.maxPersonalLeavePerYear ?? 6;
      const maxVacation = settings.maxVacationLeavePerYear ?? 6;

      return [
        (index + 1).toString(),
        p.employeeName,
        `${p.presentDays} วัน`,
        p.lateDays > 0 ? `${p.lateDays} ครั้ง (${p.totalLateMinutes} นาที)` : "0 ครั้ง",
        `${p.absentDays} วัน`,
        `${p.sickLeaveDays} วัน (สะสมปีนี้: ${p.sickLeaveDaysYear}/${maxSick})`,
        `${p.personalLeaveDays} วัน (สะสมปีนี้: ${p.personalLeaveDaysYear}/${maxPersonal})`,
        `${p.vacationLeaveDays} วัน (สะสมปีนี้: ${p.vacationLeaveDaysYear}/${maxVacation})`,
        `${p.totalLeavesThisMonth} วัน`
      ];
    });

    autoTable(doc, {
      startY: 34,
      head: leaveTableHeaders,
      body: leaveTableRows,
      theme: "striped",
      styles: {
        font: regularBase64 ? "Sarabun" : "helvetica",
        fontSize: 8.5,
        cellPadding: 3,
        textColor: textColor,
        valign: "middle"
      },
      headStyles: {
        font: regularBase64 ? "Sarabun" : "helvetica",
        fontStyle: "bold",
        fillColor: secondaryColor,
        textColor: [255, 255, 255],
        fontSize: 8.5,
        halign: "center"
      },
      columnStyles: {
        0: { halign: "center", cellWidth: 10 },
        1: { fontStyle: "bold", cellWidth: 25 },
        2: { halign: "center" },
        3: { halign: "center" },
        4: { halign: "center", textColor: [220, 38, 38] },
        5: { halign: "center" },
        6: { halign: "center" },
        7: { halign: "center" },
        8: { halign: "center", fontStyle: "bold" }
      },
      didDrawPage: (data) => {
        // Footer on page 2
        doc.setFont("Sarabun", "normal");
        doc.setFontSize(8);
        doc.setTextColor(148, 163, 184);
        const pageCount = doc.getNumberOfPages();
        doc.text(`หน้า ${pageCount}`, 196, 287, { align: "right" });
        doc.text(`เอกสารสรุปรายเดือนอย่างเป็นทางการ - ShiftMaster`, 14, 287);
      }
    });

    if (onProgress) onProgress("เอกสารเสร็จสมบูรณ์ กำลังดาวน์โหลด...");

    // 6. Save the PDF
    const filename = `Report_${storeName}_${year}_${month.toString().padStart(2, "0")}.pdf`;
    doc.save(filename);

    if (onProgress) onProgress("");
    return true;
  } catch (error) {
    console.error("PDF generation failed:", error);
    if (onProgress) onProgress("เกิดข้อผิดพลาดในการสร้างไฟล์ PDF");
    throw error;
  }
}
