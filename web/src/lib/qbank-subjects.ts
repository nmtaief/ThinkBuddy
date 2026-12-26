// All subjects present in the 14k question bank (Drive 9-10 science +
// class 6-10 original + NCTBench/BEnQA open banks). One list so Quiz and
// Written filters never drift apart again.
export const QBANK_SUBJECTS: { slug: string; bn: string; en: string }[] = [
  { slug: "math", bn: "সাধারণ গণিত", en: "General Math" },
  { slug: "higher_math", bn: "উচ্চতর গণিত", en: "Higher Math" },
  { slug: "science", bn: "সাধারণ বিজ্ঞান", en: "General Science" },
  { slug: "physics", bn: "পদার্থবিজ্ঞান", en: "Physics" },
  { slug: "chemistry", bn: "রসায়ন", en: "Chemistry" },
  { slug: "biology", bn: "জীববিজ্ঞান", en: "Biology" },
  { slug: "bangla", bn: "বাংলা", en: "Bangla" },
  { slug: "english", bn: "ইংরেজি", en: "English" },
  { slug: "ict", bn: "তথ্য ও যোগাযোগ প্রযুক্তি", en: "ICT" },
  { slug: "bgs", bn: "বাংলাদেশ ও বিশ্বপরিচয়", en: "Bangladesh & Global Studies" },
  { slug: "islam", bn: "ইসলাম ও নৈতিক শিক্ষা", en: "Islam & Moral Education" },
  { slug: "history", bn: "ইতিহাস", en: "History" },
  { slug: "civics", bn: "পৌরনীতি", en: "Civics" },
  { slug: "geography", bn: "ভূগোল", en: "Geography" },
  { slug: "economics", bn: "অর্থনীতি", en: "Economics" },
  { slug: "accounting", bn: "হিসাববিজ্ঞান", en: "Accounting" },
  { slug: "finance", bn: "ফিন্যান্স ও ব্যাংকিং", en: "Finance & Banking" },
  { slug: "business", bn: "ব্যবসায় উদ্যোগ", en: "Business Entrepreneurship" },
  { slug: "agriculture", bn: "কৃষি শিক্ষা", en: "Agricultural Studies" },
  { slug: "home_science", bn: "গার্হস্থ্য বিজ্ঞান", en: "Home Science" },
  { slug: "business_org", bn: "ব্যবসায় সংগঠন ও ব্যবস্থাপনা", en: "Business Organisation" },
  { slug: "gk", bn: "সাধারণ জ্ঞান", en: "General Knowledge" },
  { slug: "aptitude", bn: "বিশ্লেষণী দক্ষতা", en: "Analytical Aptitude" },
  { slug: "logic", bn: "যুক্তিবিদ্যা", en: "Logic" },
  { slug: "sociology", bn: "সমাজবিজ্ঞান", en: "Sociology" },
  // Class 6-8 subjects the audit found missing from Practice
  // (2026-12-26): setup/routine carry them, so the picker must too.
  // Grammar slugs map to the Bangla/English bank server-side.
  { slug: "bangla_grammar", bn: "বাংলা ব্যাকরণ", en: "Bangla Grammar" },
  { slug: "english_grammar", bn: "ইংরেজি ব্যাকরণ", en: "English Grammar" },
  { slug: "arts", bn: "চারু ও কারুকলা", en: "Arts & Crafts" },
  { slug: "career", bn: "জীবন ও জীবিকা", en: "Life & Livelihood" },
  { slug: "physical_education", bn: "শারীরিক শিক্ষা", en: "Physical Education" },
];

export function storedClassLevel(): number | undefined {
  if (typeof window === "undefined") return undefined;
  const n = parseInt(localStorage.getItem("tb_class_level") || "", 10);
  return n >= 6 && n <= 13 ? n : undefined;
}
