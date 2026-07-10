const fs = require("fs");
let content = fs.readFileSync("src/App.tsx", "utf-8");

content = content.replace(/neutral-50/g, "slate-50");
content = content.replace(/neutral-100/g, "slate-100");
content = content.replace(/neutral-200/g, "slate-200");
content = content.replace(/neutral-300/g, "slate-300");
content = content.replace(/neutral-400/g, "slate-400");
content = content.replace(/neutral-500/g, "slate-500");
content = content.replace(/neutral-600/g, "slate-600");
content = content.replace(/neutral-800/g, "slate-800");
content = content.replace(/neutral-900/g, "slate-900");

// Also replace emerald -> indigo for remaining items except the status checks
content = content.replace(/focus:border-emerald-500/g, "focus:border-indigo-500");
content = content.replace(/focus:ring-emerald-500/g, "focus:ring-indigo-500");
content = content.replace(/bg-emerald-600/g, "bg-indigo-600");
content = content.replace(/hover:bg-emerald-700/g, "hover:bg-indigo-700");
content = content.replace(/from-emerald-500/g, "from-indigo-500");
content = content.replace(/text-emerald-300/g, "text-indigo-300");
content = content.replace(/text-emerald-600/g, "text-indigo-600");
content = content.replace(/border-emerald-/g, "border-indigo-");
// Be careful not to replace text-emerald-700 which might be used for 'on-time'

fs.writeFileSync("src/App.tsx", content);
console.log("Replacements complete");
