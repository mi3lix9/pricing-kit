/** The VATEX codes ZATCA accepts: the category each belongs to and its official reason text (XML standard §11.2.4). */
import type { ExemptionCode } from "./Model.js"

export const VATEX: Readonly<Record<ExemptionCode, { readonly category: "Z" | "E" | "O"; readonly reason: string }>> = {
  "VATEX-SA-29": { category: "E", reason: "Financial services mentioned in Article 29 of the VAT Regulations | الخدمات المالية" },
  "VATEX-SA-29-7": { category: "E", reason: "Life insurance services mentioned in Article 29 of the VAT Regulations | عقد تأمين على الحياة" },
  "VATEX-SA-30": { category: "E", reason: "Real estate transactions mentioned in Article 30 of the VAT Regulations | التوريدات العقارية المعفاة من الضريبة" },
  "VATEX-SA-32": { category: "Z", reason: "Export of goods | صادرات السلع من المملكة" },
  "VATEX-SA-33": { category: "Z", reason: "Export of services | صادرات الخدمات من المملكة" },
  "VATEX-SA-34-1": { category: "Z", reason: "The international transport of Goods | النقل الدولي للسلع" },
  "VATEX-SA-34-2": { category: "Z", reason: "international transport of passengers | النقل الدولي للركاب" },
  "VATEX-SA-34-3": { category: "Z", reason: "services directly connected and incidental to a Supply of international passenger transport | الخدمات المرتبطة مباشرة أو عرضياً بتوريد النقل الدولي للركاب" },
  "VATEX-SA-34-4": { category: "Z", reason: "Supply of a qualifying means of transport | توريد وسائل النقل المؤهلة" },
  "VATEX-SA-34-5": { category: "Z", reason: "Any services relating to Goods or passenger transportation, as defined in article twenty five of these Regulations | الخدمات ذات الصلة بنقل السلع أو الركاب، وفقاً للتعريف الوارد بالمادة الخامسة والعشرين من اللائحة التنفيذية لنظام ضريبة القيمة المضافة" },
  "VATEX-SA-35": { category: "Z", reason: "Medicines and medical equipment | الأدوية والمعدات الطبية" },
  "VATEX-SA-36": { category: "Z", reason: "Qualifying metals | المعادن المؤهلة" },
  "VATEX-SA-EDU": { category: "Z", reason: "Private education to citizen | الخدمات التعليمية الخاصة للمواطنين" },
  "VATEX-SA-HEA": { category: "Z", reason: "Private healthcare to citizen | الخدمات الصحية الخاصة للمواطنين" },
  "VATEX-SA-MLTRY": { category: "Z", reason: "supply of qualified military goods | توريد السلع العسكرية المؤهلة" },
  "VATEX-SA-OOS": { category: "O", reason: "Services outside scope of tax / Not subject to VAT | التوريدات الغير خاضعة للضريبة" }
}
