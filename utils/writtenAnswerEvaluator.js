/**
 * Keyword-based Automatic Evaluator for Written / Typing Answers.
 *
 * Uses the curated 48-question answer key bank (from the Google Sheet) with
 * synonym-aware keyword groups, AND supports any custom `answer_guideline`
 * configured on a question in the Question Paper Builder.
 */

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "being", "but", "by",
  "can", "could", "did", "do", "does", "doing", "done", "each", "either",
  "else", "for", "from", "get", "gets", "getting", "got", "had", "has", "have",
  "having", "he", "her", "here", "hers", "him", "his", "how", "i", "id", "if",
  "in", "into", "is", "it", "its", "just", "ll", "may", "me", "might", "more",
  "most", "much", "must", "my", "no", "not", "now", "of", "on", "only", "or",
  "other", "our", "out", "over", "own", "s", "same", "say", "she", "should",
  "so", "some", "such", "t", "than", "that", "the", "their", "them", "then",
  "there", "these", "they", "this", "those", "through", "to", "too", "under",
  "up", "us", "ve", "very", "was", "we", "were", "what", "when", "where",
  "which", "while", "who", "whom", "why", "will", "with", "would", "you",
  "your", "yours", "also", "like", "give", "given", "gives", "explain", "name",
  "any", "two", "deck", "says", "further", "detail", "doesn", "dont", "isn",
  "aren", "won", "wouldn", "shouldn", "couldn", "didn", "try", "make", "take",
  "based", "need", "needs", "want", "wants", "ask", "asks", "asked", "student",
  "students", "tell", "show", "shows", "kind", "using", "use", "used", "about",
  "after", "before", "during", "between", "first", "second", "then", "per",
  "one", "type", "types", "course", "courses", "question", "answer", "fee",
  "fees", "program", "programs", "training", "few", "words", "few", "say",
  "exactly", "happens", "long", "usual", "expect", "help", "change", "choose",
  "convince", "customer", "enquirer", "enquirers", "enquiry",
]);

const QUESTION_SYNONYMS = {
  types: "type",
  enquirer: "customer",
  enquirers: "customer",
  enquiry: "customer",
  enquiries: "customer",
  customers: "customer",
  convert: "change",
  converting: "change",
  shift: "change",
  move: "change",
  assign: "choose",
  select: "choose",
  pick: "choose",
  decide: "choose",
  timing: "schedule",
  timings: "schedule",
  schedules: "schedule",
  scheduled: "schedule",
  batches: "batch",
  customised: "customized",
  customise: "customized",
  customize: "customized",
  selflearn: "self learning",
  "self-learn": "self learning",
  "self-learning": "self learning",
  "one-to-one": "one to one",
  "1-to-1": "one to one",
  "1:1": "one to one",
  "fast-track": "fast track",
  "special-track": "special track",
  addon: "add on",
  "add-on": "add on",
  "pre-gst": "before gst",
  "without gst": "before gst",
  "excl gst": "before gst",
  "excluding gst": "before gst",
  "incl gst": "including gst",
  "with gst": "including gst",
  modules: "module",
  tools: "module",
  capstone: "project",
  projects: "project",
  certificates: "certificate",
  certification: "certificate",
  certifications: "certificate",
  recognised: "recognized",
  followups: "follow up",
  followup: "follow up",
  "follow-up": "follow up",
  behaviour: "behavior",
  careerfast: "careerfast",
  qubinex: "qubinex",
  acte: "acte",
};

/**
 * Curated Answer Key Bank for all 48 questions from the Google Sheet.
 * Each keyword group has:
 *  - label: Human-readable keyword name shown in feedback
 *  - terms: Array of accepted lowercase phrases/synonyms (matching ANY term satisfies the group)
 *  - weight: Optional weight (defaults to 1)
 */
const ANSWER_KEY_BANK = [
  // --- Customer Types and Sales Conversion Strategies ---
  {
    id: 1,
    category: "Customer Types and Sales Conversion Strategies",
    question: "What are the 7 types of enquirers?",
    answer:
      "Online course: wants to learn a specific technology online, Offline course: wants classroom training, Placement-oriented: wants help getting a job, Certification-oriented: wants proof of learning, Internship-oriented: wants practical exposure, Self-learning: wants to study at their own pace, Customised learning: wants a curriculum built around their need.",
    keywords: [
      { label: "Online course", terms: ["online"] },
      { label: "Offline / Classroom course", terms: ["offline", "classroom"] },
      { label: "Placement-oriented", terms: ["placement", "job oriented", "getting a job", "job"] },
      { label: "Certification-oriented", terms: ["certification", "certificate", "proof of learning"] },
      { label: "Internship-oriented", terms: ["internship", "practical exposure"] },
      { label: "Self-learning", terms: ["self learning", "self learn", "own pace", "video only", "self study", "self paced"] },
      { label: "Customised learning", terms: ["customised", "customized", "custom curriculum", "custom syllabus", "custom"] },
    ],
  },
  {
    id: 2,
    category: "Customer Types and Sales Conversion Strategies",
    question: "How do you change a classroom enquiry into an online one?",
    answer: "If the enquirer's course isn't on that classroom list, offer online.",
    keywords: [
      { label: "Course not in classroom list / unavailable", terms: ["not on", "isn't on", "isnt on", "not available", "unavailable", "classroom list", "not offered", "no classroom", "don't have classroom", "not in list", "course isn't", "not listed", "not there"] },
      { label: "Offer online", terms: ["offer online", "online course", "online batch", "online mode", "online class", "online training", "suggest online", "online"] },
    ],
  },
  {
    id: 3,
    category: "Customer Types and Sales Conversion Strategies",
    question: "How do you choose a suitable batch and timing for a classroom Enquirers?",
    answer: "Will convince based on the availability.",
    keywords: [
      { label: "Convince", terms: ["convince", "adjust", "align", "guide", "offer", "suggest", "assign"] },
      { label: "Availability", terms: ["availability", "available", "open slot", "open batch", "vacant", "batch timing", "schedule"] },
    ],
  },
  {
    id: 4,
    category: "Customer Types and Sales Conversion Strategies",
    question: "How do you convince a customer who only wants placement to join a training program?",
    answer:
      "We provide placement assistance during the training and after completion. Back it with trainer-wise placement assistance, mock interviews and references to Wipro, Accenture, Capgemini, Genpact and Tech Mahindra. Placement comes through the training, so the training is part of it.",
    keywords: [
      { label: "Placement assistance", terms: ["placement assistance", "placement support", "placement help"] },
      { label: "During and after training", terms: ["during", "after completion", "after training", "after course"] },
      { label: "Trainer-wise placement / Mock interviews", terms: ["trainer-wise", "trainer wise", "mock interview", "mock"] },
      { label: "Company references (Wipro/Accenture/Capgemini/Genpact/Tech Mahindra)", terms: ["wipro", "accenture", "capgemini", "genpact", "tech mahindra"] },
      { label: "Training is part of placement", terms: ["part of", "through the training", "through training", "comes through"] },
    ],
  },
  {
    id: 5,
    category: "Customer Types and Sales Conversion Strategies",
    question: "How do you convince a customer who only wants a certificate to join a complete training program?",
    answer:
      "Three certificates are offered: ACTE Course Completion, an internship certificate for eligible students and a CareerFast placement program certificate. Only a full course earns all three.",
    keywords: [
      { label: "Three certificates", terms: ["three certificate", "3 certificate", "all three", "3 types"] },
      { label: "ACTE Course Completion", terms: ["acte", "course completion"] },
      { label: "Internship certificate", terms: ["internship", "qubinex"] },
      { label: "CareerFast placement certificate", terms: ["careerfast", "placement program certificate", "placement certificate"] },
      { label: "Full course earns all", terms: ["full course", "complete course", "complete training", "only a full", "all three"] },
    ],
  },
  {
    id: 6,
    category: "Customer Types and Sales Conversion Strategies",
    question: "How do you convince a customer who only wants an internship to join a training program?",
    answer:
      "Internships are offered for specific courses (Digital Marketing, Data Analytics, Data Science, Gen AI). The Qubinex Internship certificate is for eligible students, so enrolling in the course is how they qualify.",
    keywords: [
      { label: "Specific courses", terms: ["digital marketing", "data analytics", "data science", "gen ai", "specific course"] },
      { label: "Qubinex Internship certificate", terms: ["qubinex", "internship certificate"] },
      { label: "Eligible students", terms: ["eligible", "qualify", "eligibility"] },
      { label: "Enroll in course to qualify", terms: ["enroll", "enrol", "join the course", "enrolling", "join training"] },
    ],
  },
  {
    id: 7,
    category: "Customer Types and Sales Conversion Strategies",
    question: "How do you convince a customer who only wants self learn to join a structured training program?",
    answer:
      "However, the video-only option is there. I try to explain the structured program and its benefits to convince him to take the structured training program. After I discussed with the RA team.",
    keywords: [
      { label: "Video-only option", terms: ["video only", "video-only", "recorded video", "recorded"] },
      { label: "Explain structured program benefits", terms: ["structured", "benefit", "benefits", "explain"] },
      { label: "Discuss with RA team", terms: ["ra team", "ra", "discuss"] },
    ],
  },
  {
    id: 8,
    category: "Customer Types and Sales Conversion Strategies",
    question: "How do you convince a customer who only wants customised learning to join a structured training program?",
    answer: "We offer training on a customised curriculum based on your requirement.",
    keywords: [
      { label: "Customised curriculum", terms: ["customised curriculum", "customized curriculum", "customised syllabus", "customized syllabus", "custom curriculum", "customised", "customized"] },
      { label: "Based on requirement", terms: ["requirement", "requirements", "need", "needs"] },
    ],
  },
  {
    id: 9,
    category: "Customer Types and Sales Conversion Strategies",
    question: "How do you convince a customer who only wants server to join a structured training program?",
    answer:
      "However, the server-only option is there. I try to explain the structured program and its benefits to convince him to take the structured training program. After I discussed with the server team.",
    keywords: [
      { label: "Server-only option", terms: ["server only", "server-only"] },
      { label: "Explain structured program benefits", terms: ["structured", "benefit", "benefits", "explain"] },
      { label: "Discuss with server team", terms: ["server team", "discuss"] },
    ],
  },

  // --- Course Knowledge ---
  {
    id: 10,
    category: "Course Knowledge",
    question: "What are the most popular courses now?",
    answer: "Data analytics, Data Science, Cloud computing, SAP FICO, SAP MM.",
    keywords: [
      { label: "Data Analytics", terms: ["data analytics", "analytics"] },
      { label: "Data Science", terms: ["data science"] },
      { label: "Cloud Computing", terms: ["cloud computing", "cloud"] },
      { label: "SAP FICO", terms: ["sap fico", "fico"] },
      { label: "SAP MM", terms: ["sap mm"] },
    ],
  },
  {
    id: 11,
    category: "Course Knowledge",
    question: "Name any 5 modules or tools in the Full Stack Developer course.",
    answer: "HTML, CSS, JavaScript, Angular or React, Python (or Java), MySQL.",
    requireCount: 5,
    keywords: [
      { label: "HTML", terms: ["html"] },
      { label: "CSS", terms: ["css"] },
      { label: "JavaScript", terms: ["javascript", "js"] },
      { label: "Angular / React", terms: ["angular", "react"] },
      { label: "Python / Java", terms: ["python", "java"] },
      { label: "MySQL", terms: ["mysql", "sql"] },
    ],
  },
  {
    id: 12,
    category: "Course Knowledge",
    question: "Name any 5 modules or tools in the Data Analytics course.",
    answer: "Power BI, Excel, SQL, Tableau, Python.",
    requireCount: 5,
    keywords: [
      { label: "Power BI", terms: ["power bi", "powerbi"] },
      { label: "Excel", terms: ["excel"] },
      { label: "SQL", terms: ["sql"] },
      { label: "Tableau", terms: ["tableau"] },
      { label: "Python", terms: ["python"] },
    ],
  },
  {
    id: 13,
    category: "Course Knowledge",
    question: "Name any 5 modules or tools in the Data Science course.",
    answer: "Python, Machine Learning, SQL, Pandas, NumPy.",
    requireCount: 5,
    keywords: [
      { label: "Python", terms: ["python"] },
      { label: "Machine Learning", terms: ["machine learning", "ml"] },
      { label: "SQL", terms: ["sql"] },
      { label: "Pandas", terms: ["pandas"] },
      { label: "NumPy", terms: ["numpy"] },
    ],
  },
  {
    id: 14,
    category: "Course Knowledge",
    question: "Name any 5 modules or tools in the Cloud Computing course.",
    answer: "AWS, Microsoft Azure, Google Cloud (GCP).",
    keywords: [
      { label: "AWS", terms: ["aws", "amazon web services"] },
      { label: "Microsoft Azure", terms: ["azure", "microsoft azure"] },
      { label: "Google Cloud (GCP)", terms: ["gcp", "google cloud"] },
    ],
  },
  {
    id: 15,
    category: "Course Knowledge",
    question: "Name any 5 modules or tools in the Software Testing course.",
    answer: "Manual Testing, Selenium with Java, Core Java, SQL. The Playwright version replaces Selenium with Playwright.",
    keywords: [
      { label: "Manual Testing", terms: ["manual testing", "manual"] },
      { label: "Selenium", terms: ["selenium"] },
      { label: "Core Java / Java", terms: ["core java", "java"] },
      { label: "SQL", terms: ["sql"] },
      { label: "Playwright", terms: ["playwright"] },
    ],
  },
  {
    id: 16,
    category: "Course Knowledge",
    question: "Name any 5 modules or tools in the SAP FICO course.",
    answer: "SAP ERP, General Ledger, AP/AR, Asset Accounting, CO",
    requireCount: 5,
    keywords: [
      { label: "SAP ERP", terms: ["sap erp", "erp"] },
      { label: "General Ledger", terms: ["general ledger", "gl"] },
      { label: "AP/AR", terms: ["ap/ar", "accounts payable", "accounts receivable", "ap ar"] },
      { label: "Asset Accounting", terms: ["asset accounting", "aa"] },
      { label: "CO (Controlling)", terms: ["co", "controlling"] },
    ],
  },
  {
    id: 17,
    category: "Course Knowledge",
    question: "Name any 5 modules or tools in the SAP MM course.",
    answer: "SAP ERP, Material Management, Purchasing, Inventory, Logistics.",
    requireCount: 5,
    keywords: [
      { label: "SAP ERP", terms: ["sap erp", "erp"] },
      { label: "Material Management", terms: ["material management", "materials management", "mm"] },
      { label: "Purchasing", terms: ["purchasing", "procurement"] },
      { label: "Inventory", terms: ["inventory"] },
      { label: "Logistics", terms: ["logistics"] },
    ],
  },

  // --- Pricing Awareness ---
  {
    id: 18,
    category: "Pricing Awareness",
    question: "What is the offer fee for SAP MM before GST?",
    answer: "SAP MM offer fee before GST: ₹32,500 (₹38,350 with GST).",
    keywords: [
      { label: "₹32,500 (before GST)", terms: ["32500", "32,500", "32.5k"] },
    ],
  },
  {
    id: 19,
    category: "Pricing Awareness",
    question: "What is the offer fee for Gen AI and Agentic AI before GST?",
    answer: "Gen AI & Agentic AI offer fee before GST: ₹21,500 (₹25,370 with GST).",
    keywords: [
      { label: "₹21,500 (before GST)", terms: ["21500", "21,500", "21.5k"] },
    ],
  },
  {
    id: 20,
    category: "Pricing Awareness",
    question: "What is the value of the free AI course?",
    answer: "Free AI course value: ₹22,000.",
    keywords: [
      { label: "₹22,000", terms: ["22000", "22,000", "22k"] },
    ],
  },
  {
    id: 21,
    category: "Pricing Awareness",
    question: "A student asks the Data Analytics fee. Say exactly how you would quote it.",
    answer:
      "Quoting Data Analytics: First state the actual price, ₹33,010. Then land on the final fee: ₹21,500 + GST. Don't explain that 18% is GST and 3% is a platform charge; the deck says that is unnecessary.",
    keywords: [
      { label: "Actual price ₹33,010", terms: ["33010", "33,010"] },
      { label: "Final fee ₹21,500", terms: ["21500", "21,500", "21.5k"] },
      { label: "+ GST", terms: ["gst"] },
      { label: "Don't split 18% / 3%", terms: ["don't explain", "dont explain", "do not explain", "unnecessary", "18%", "3%", "platform charge"] },
    ],
  },
  {
    id: 22,
    category: "Pricing Awareness",
    question: "A student has ₹27,000 including GST. Which courses can you offer?",
    answer:
      "Full Stack (Python), Full Stack (Java), Data Analytics, Data Science, Digital Marketing, Gen AI & Agentic AI, AI with ML.",
    keywords: [
      { label: "Full Stack (Python)", terms: ["full stack python", "full stack (python)", "python full stack"] },
      { label: "Full Stack (Java)", terms: ["full stack java", "full stack (java)", "java full stack"] },
      { label: "Data Analytics", terms: ["data analytics"] },
      { label: "Data Science", terms: ["data science"] },
      { label: "Digital Marketing", terms: ["digital marketing"] },
      { label: "Gen AI & Agentic AI", terms: ["gen ai", "agentic ai"] },
      { label: "AI with ML", terms: ["ai with ml", "ai ml", "ai/ml"] },
    ],
  },

  // --- Project ---
  {
    id: 23,
    category: "Project",
    question: "Name two capstone projects for Full Stack (Python).",
    answer:
      "Full Stack (Python): AI-Powered Job Portal with Resume Screening; Multi-Vendor E-Commerce Platform.",
    keywords: [
      { label: "AI-Powered Job Portal / Resume Screening", terms: ["job portal", "resume screening"] },
      { label: "Multi-Vendor E-Commerce Platform", terms: ["multi-vendor", "multi vendor", "e-commerce", "ecommerce"] },
    ],
  },
  {
    id: 24,
    category: "Project",
    question: "Name two capstone projects for Data Analytics.",
    answer:
      "Data Analytics: Business Intelligence & Executive KPI Dashboard; Customer Behaviour & Sales Forecasting.",
    keywords: [
      { label: "Business Intelligence & KPI Dashboard", terms: ["business intelligence", "kpi dashboard", "executive kpi", "kpi"] },
      { label: "Customer Behaviour & Sales Forecasting", terms: ["customer behaviour", "customer behavior", "sales forecasting", "forecasting"] },
    ],
  },
  {
    id: 25,
    category: "Project",
    question: "Name two capstone projects for AWS & DevOps.",
    answer:
      "AWS & DevOps: End-to-End CI/CD with Jenkins, Docker & K8s; Automated AWS Deployment using Terraform.",
    keywords: [
      { label: "CI/CD with Jenkins, Docker & K8s", terms: ["ci/cd", "cicd", "jenkins", "docker", "k8s", "kubernetes"] },
      { label: "Automated AWS Deployment using Terraform", terms: ["terraform", "aws deployment", "automated aws"] },
    ],
  },
  {
    id: 26,
    category: "Project",
    question: "A marketing graduate asks what they will build. Which two projects would you explain, and why?",
    answer:
      "Marketing graduate. I'd explain two Digital Marketing with AI projects: AI-Powered SEO & Generative Engine Optimization: it builds on what a marketing graduate already knows and adds the AI skills employers want. Meta & Google Ads Performance Optimization: it is a hands-on paid-ads project that shows measurable results.",
    keywords: [
      { label: "AI-Powered SEO & Generative Engine Optimization", terms: ["seo", "generative engine optimization", "geo", "ai-powered seo"] },
      { label: "Meta & Google Ads Performance Optimization", terms: ["meta", "google ads", "paid ads", "paid-ads", "ads performance"] },
      { label: "AI skills / builds on marketing background", terms: ["ai skills", "already knows", "employers want", "builds on"] },
      { label: "Hands-on / measurable results", terms: ["hands-on", "hands on", "measurable"] },
    ],
  },
  {
    id: 27,
    category: "Project",
    question: 'A student asks, "Will I get practical experience?" Answer using a project.',
    answer:
      'Yes. You will build a Business Intelligence & Executive KPI Dashboard, the kind of reporting companies use. You will work with Power BI, SQL and Excel on a real-time, industry-style use case, so you will have a finished project to show in interviews.',
    keywords: [
      { label: "Business Intelligence / KPI Dashboard", terms: ["business intelligence", "kpi dashboard", "dashboard", "project"] },
      { label: "Power BI / SQL / Excel", terms: ["power bi", "powerbi", "sql", "excel"] },
      { label: "Real-time / industry use case", terms: ["real-time", "real time", "realtime", "industry"] },
      { label: "Show in interviews", terms: ["interview", "interviews", "portfolio"] },
    ],
  },

  // --- Add-on Services and Student Benefits ---
  {
    id: 28,
    category: "Add-on Services and Student Benefits",
    question: "Explain the 6 add-on services.",
    answer:
      "Exclusive HR: dedicated placement support, LMS access: recorded videos, AI course: worth ₹22,000, Company-based aptitude: worth ₹18,000, CareerFast profile boost: 100+ fresh live job updates every day, Mock / placement sessions: held regularly after class.",
    keywords: [
      { label: "Exclusive HR / Placement support", terms: ["exclusive hr", "dedicated placement", "hr"] },
      { label: "LMS access / Recorded videos", terms: ["lms", "recorded video", "recorded session", "recorded"] },
      { label: "AI course (₹22,000)", terms: ["ai course", "22000", "22,000"] },
      { label: "Company-based aptitude (₹18,000)", terms: ["aptitude", "18000", "18,000"] },
      { label: "CareerFast profile boost (100+ jobs/day)", terms: ["careerfast", "100+", "job updates", "profile boost", "live job"] },
      { label: "Mock / placement sessions", terms: ["mock", "placement session", "mock interview"] },
    ],
  },
  {
    id: 29,
    category: "Add-on Services and Student Benefits",
    question: "What are the AI and company-based aptitude programs, and what is the value of the free program?",
    answer:
      "AI and aptitude programs. Both are complimentary. The AI course is worth ₹22,000 and the company-based aptitude program is worth ₹18,000, so the free value is ₹40,000 in total.",
    keywords: [
      { label: "Complimentary / Free", terms: ["complimentary", "free", "bonus", "included"] },
      { label: "AI course ₹22,000", terms: ["22000", "22,000", "22k"] },
      { label: "Aptitude ₹18,000", terms: ["18000", "18,000", "18k"] },
      { label: "Total ₹40,000", terms: ["40000", "40,000", "40k"] },
    ],
  },
  {
    id: 30,
    category: "Add-on Services and Student Benefits",
    question: "What does the LMS offer students?",
    answer:
      "What the LMS offers. Students get recorded sessions through an LMS login. CareerFast is a separate platform with 100+ fresh job updates every day.",
    keywords: [
      { label: "Recorded sessions / videos", terms: ["recorded session", "recorded video", "recorded", "recording"] },
      { label: "LMS login / portal", terms: ["lms login", "login", "portal", "access"] },
      { label: "CareerFast (separate platform, 100+ jobs)", terms: ["careerfast", "100+", "job updates", "separate platform"] },
    ],
  },

  // --- Certificate Knowledge and Awareness ---
  {
    id: 31,
    category: "Certificate Knowledge and Awareness",
    question: "What are the 3 types of certificates?",
    answer:
      "3 types: ACTE Course Completion, CareerFast Placement Preparation (placement program certificate) and Qubinex Internship (for eligible students).",
    keywords: [
      { label: "ACTE Course Completion", terms: ["acte", "course completion"] },
      { label: "CareerFast Placement Preparation", terms: ["careerfast", "placement preparation", "placement program"] },
      { label: "Qubinex Internship", terms: ["qubinex", "internship"] },
    ],
  },
  {
    id: 32,
    category: "Certificate Knowledge and Awareness",
    question: "Explain the ACTE Course Completion Certificate in few words.",
    answer:
      "ACTE Course Completion: A recognised certificate issued by ACTE Technologies after the course.",
    keywords: [
      { label: "Recognised certificate", terms: ["recognised", "recognized", "valid", "verified"] },
      { label: "ACTE Technologies", terms: ["acte technologies", "acte"] },
      { label: "Issued after course", terms: ["after the course", "after course", "completion", "completing"] },
    ],
  },
  {
    id: 33,
    category: "Certificate Knowledge and Awareness",
    question: "Explain the Qubinex Certificate in few words.",
    answer:
      "Qubinex: The internship certificate, given only to eligible students. Internships are offered for Digital Marketing, Data Analytics, Data Science and Gen AI. It proves practical exposure.",
    keywords: [
      { label: "Internship certificate", terms: ["internship"] },
      { label: "Eligible students", terms: ["eligible", "eligibility"] },
      { label: "Practical exposure", terms: ["practical exposure", "practical"] },
      { label: "Specific courses (DM/DA/DS/Gen AI)", terms: ["digital marketing", "data analytics", "data science", "gen ai"] },
    ],
  },
  {
    id: 34,
    category: "Certificate Knowledge and Awareness",
    question: "Explain the Careerfast Certificate in few words.",
    answer:
      "CareerFast: The placement program certificate, tied to the CareerFast platform with its daily feed of 100+ fresh job openings. It shows the student completed placement preparation.",
    keywords: [
      { label: "Placement program certificate", terms: ["placement program", "placement preparation", "placement certificate"] },
      { label: "CareerFast platform", terms: ["careerfast"] },
      { label: "100+ fresh job openings", terms: ["100+", "job opening", "job update", "fresh job", "daily"] },
    ],
  },

  // --- FAQ ---
  {
    id: 35,
    category: "FAQ",
    question: "What is the fee for a fast-track batch?",
    answer: "Minimum 2 to 3k more than the actual price based on the technology.",
    keywords: [
      { label: "2 to 3k extra", terms: ["2 to 3k", "2k to 3k", "2000 to 3000", "2,000 to 3,000", "2-3k", "2000 - 3000", "2k", "3k"] },
      { label: "More than actual price", terms: ["more than actual", "actual price", "above actual", "extra", "additional"] },
      { label: "Based on technology", terms: ["technology", "course"] },
    ],
  },
  {
    id: 36,
    category: "FAQ",
    question: "What is the fee for one-to-one training?",
    answer: "Minimum 3 to 5k more than the actual price based on the technology.",
    keywords: [
      { label: "3 to 5k extra", terms: ["3 to 5k", "3k to 5k", "3000 to 5000", "3,000 to 5,000", "3-5k", "3000 - 5000", "3k", "5k"] },
      { label: "More than actual price", terms: ["more than actual", "actual price", "above actual", "extra", "additional"] },
      { label: "Based on technology", terms: ["technology", "course"] },
    ],
  },
  {
    id: 37,
    category: "FAQ",
    question: "What is the fee for a customised syllabus?",
    answer: "The price is differ from the actual price based on the his need and requirement in that technology.",
    keywords: [
      { label: "Differs from actual price", terms: ["differ", "varies", "vary", "different", "actual price", "depends"] },
      { label: "Based on need & requirement", terms: ["need", "requirement", "requirements"] },
      { label: "Technology", terms: ["technology", "course"] },
    ],
  },
  {
    id: 38,
    category: "FAQ",
    question: "How much discount can we give if a student asks for a lower fee?",
    answer: "Maximum 2000 rupees we can offer that also after getting managers approval.",
    keywords: [
      { label: "Maximum ₹2,000", terms: ["2000", "2,000", "2k"] },
      { label: "Manager's approval", terms: ["manager", "approval", "approve"] },
    ],
  },
  {
    id: 39,
    category: "FAQ",
    question: "What are the usual course length and class timings?",
    answer:
      "For Online 1.5 to 2 months, For Classroom 3 months. Timings 1.5 - 2 hrs per day in Weekdays. 3 - 4hrs in weekends",
    keywords: [
      { label: "Online: 1.5 to 2 months", terms: ["1.5 to 2 month", "1.5 - 2 month", "1.5-2 month", "2 months"] },
      { label: "Classroom: 3 months", terms: ["3 month", "3 months", "three month"] },
      { label: "Weekdays: 1.5-2 hrs/day", terms: ["1.5 - 2 hr", "1.5-2 hr", "1.5 to 2 hr", "weekday"] },
      { label: "Weekends: 3-4 hrs", terms: ["3 - 4 hr", "3-4 hr", "3 to 4 hr", "weekend"] },
    ],
  },
  {
    id: 40,
    category: "FAQ",
    question: "How long do regular, fast-track and special-track batches last?",
    answer:
      "For regular 1.5 to 2 months fast track and special track are completely based on their grospping power. Same for classrooms.",
    keywords: [
      { label: "Regular: 1.5 to 2 months", terms: ["1.5 to 2 month", "1.5 - 2 month", "1.5-2 month", "2 months"] },
      { label: "Based on grasping power", terms: ["grasping", "grospping", "learning pace", "understanding", "own pace", "speed"] },
      { label: "Same for classroom", terms: ["classroom", "same"] },
    ],
  },
  {
    id: 41,
    category: "FAQ",
    question: "How are regular and fast-track batches different?",
    answer:
      "Timings is the main difference. For regular 1.5 - 2hrs per day but in fast track it may higher then their availabilities.",
    keywords: [
      { label: "Timings is main difference", terms: ["timing", "timings", "duration", "hours"] },
      { label: "Regular: 1.5-2 hrs/day", terms: ["1.5 - 2", "1.5-2", "1.5 to 2"] },
      { label: "Fast track: higher hours / based on availability", terms: ["higher", "more hours", "availability", "availabilities", "longer"] },
    ],
  },
  {
    id: 42,
    category: "FAQ",
    question: "What starting salary can freshers and experienced people expect?",
    answer: "3 LPA to 6 LPA",
    keywords: [
      { label: "3 LPA", terms: ["3 lpa", "3lpa", "3 lakh", "3 to 6", "3-6"] },
      { label: "6 LPA", terms: ["6 lpa", "6lpa", "6 lakh", "3 to 6", "3-6"] },
    ],
  },
  {
    id: 43,
    category: "FAQ",
    question: "Is there a global certificate for this technology?",
    answer: "No",
    keywords: [
      { label: "No", terms: ["no", "not available", "don't provide", "do not provide", "no global"] },
    ],
  },
  {
    id: 44,
    category: "FAQ",
    question: "Will ACTE help with placement after training?",
    answer: "Yes, during and after training",
    keywords: [
      { label: "Yes", terms: ["yes"] },
      { label: "During training", terms: ["during"] },
      { label: "After training", terms: ["after"] },
    ],
  },
  {
    id: 45,
    category: "FAQ",
    question: "What happens if I miss one or more classes?",
    answer:
      "If you miss one or two the trainer will conduct separate session before going to proceed further sessions. If it more then you should take a separate training or joined with next batch",
    keywords: [
      { label: "Miss 1-2 classes: separate / backup session", terms: ["separate session", "backup", "one or two", "1 or 2", "1-2", "trainer will conduct"] },
      { label: "More classes: separate training or next batch", terms: ["next batch", "separate training", "another batch", "rejoin", "join next"] },
    ],
  },
  {
    id: 46,
    category: "FAQ",
    question: "What is the first step in the CRM lead process?",
    answer: "Adding the Lead.",
    keywords: [
      { label: "Adding the Lead", terms: ["adding the lead", "add lead", "adding lead", "create lead", "creating lead", "add the lead"] },
    ],
  },
  {
    id: 47,
    category: "FAQ",
    question: "What are the types of lead sources in the CRM?",
    answer: "Call, Website (ACTE CRM, Live Leads), SMO (social media), Live chat, Reference",
    keywords: [
      { label: "Call", terms: ["call", "calls", "phone"] },
      { label: "Website / Live Leads", terms: ["website", "acte crm", "live lead", "web"] },
      { label: "SMO / Social media", terms: ["smo", "social media"] },
      { label: "Live chat", terms: ["live chat", "chat"] },
      { label: "Reference", terms: ["reference", "referral"] },
    ],
  },

  // --- Closure Pathway ---
  {
    id: 48,
    category: "Closure Pathway",
    question: "Explain the 9 proven steps to turn a lead into a customer.",
    answer:
      "1. Understand student requirements: background, career goal, skill level. 2. Explain the course: overview, key technologies and tools, skills and career outcome. 3. Explain the top 2 projects: real-time projects and industry use cases. 4. Explain add-on benefits: AI & aptitude training, LMS & recorded videos, job preparation support, placement assistance. 5. Explain the 3 types of certification: Course Completion, Placement Program and Internship. 6. Explain course fees: total fee, offer price or discount, payment options (EMI, installment, etc.). 7. Ask for the expected joining date: confirm the preferred batch date. 8. Send course details by WhatsApp: brochure, syllabus, projects and benefits, fees and batch details. 9. Make follow-up calls: share updates, address concerns, convert to admission.",
    keywords: [
      { label: "1. Understand requirements", terms: ["requirement", "requirements", "background", "career goal", "skill level"] },
      { label: "2. Explain the course", terms: ["explain the course", "overview", "technologies", "tools", "career outcome"] },
      { label: "3. Top 2 projects", terms: ["project", "projects", "use case", "real-time", "real time"] },
      { label: "4. Add-on benefits", terms: ["add-on", "add on", "lms", "aptitude", "placement assistance", "benefit"] },
      { label: "5. 3 certifications", terms: ["certificat", "course completion", "internship"] },
      { label: "6. Course fees & payment options", terms: ["fee", "fees", "emi", "installment", "discount", "offer price"] },
      { label: "7. Expected joining date", terms: ["joining date", "batch date", "when to join", "preferred date"] },
      { label: "8. Send details via WhatsApp", terms: ["whatsapp", "brochure", "syllabus"] },
      { label: "9. Follow-up calls", terms: ["follow-up", "follow up", "followup", "convert"] },
    ],
  },
];

// --- Normalization Helpers ---

function normalizeText(str = "") {
  return String(str || "")
    .toLowerCase()
    .replace(/₹|rs\.?|inr/g, " ")
    .replace(/[“”"'`’‘]/g, "")
    .replace(/–|—/g, "-")
    .replace(/[,:;!?()[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeForNumbers(str = "") {
  return String(str || "")
    .toLowerCase()
    .replace(/(\d),(\d)/g, "$1$2")
    .replace(/[“”"'`’‘]/g, "")
    .replace(/₹|rs\.?|inr/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const QUESTION_STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "being", "but", "by",
  "can", "could", "did", "do", "does", "for", "from", "get", "how", "i",
  "if", "in", "into", "is", "it", "its", "may", "my", "no", "not", "now",
  "of", "on", "only", "or", "other", "our", "out", "over", "own", "say",
  "should", "so", "some", "such", "than", "that", "the", "their", "them",
  "then", "there", "these", "they", "this", "those", "to", "too", "up",
  "very", "was", "we", "were", "what", "when", "where", "which", "who",
  "why", "will", "with", "would", "you", "your", "any", "one", "few",
  "words", "about", "based",
]);

function tokenizeQuestion(str = "") {
  const cleaned = normalizeText(str).replace(/[-/]/g, " ");
  const rawTokens = cleaned.split(/\s+/).filter(Boolean);
  const tokens = new Set();
  for (const tok of rawTokens) {
    const mapped = QUESTION_SYNONYMS[tok] || tok;
    mapped.split(/\s+/).forEach((part) => {
      if (part.length > 1 || /^\d+$/.test(part)) tokens.add(part);
    });
  }
  return tokens;
}

/**
 * Finds the best matching entry in ANSWER_KEY_BANK for a given question text.
 * Returns null if no entry exceeds the similarity threshold.
 */
function findBestBankMatch(questionText) {
  if (!questionText || !String(questionText).trim()) return null;

  const qNorm = normalizeText(questionText);
  const qTokens = tokenizeQuestion(questionText);
  const qCore = new Set([...qTokens].filter((t) => !QUESTION_STOP_WORDS.has(t)));

  let best = null;
  let bestScore = 0;

  for (const entry of ANSWER_KEY_BANK) {
    const eNorm = normalizeText(entry.question);

    // Exact normalized match
    if (qNorm === eNorm) {
      return { entry, score: 1 };
    }

    const eTokens = tokenizeQuestion(entry.question);
    const eCore = new Set([...eTokens].filter((t) => !QUESTION_STOP_WORDS.has(t)));

    // Overlap on core (non-stop) words + small boost for full token overlap
    let coreHit = 0;
    for (const t of eCore) {
      if (qCore.has(t)) coreHit += 1;
    }
    let allHit = 0;
    for (const t of eTokens) {
      if (qTokens.has(t)) allHit += 1;
    }

    const eCoreRecall = eCore.size > 0 ? coreHit / eCore.size : 0;
    const qCoreRecall = qCore.size > 0 ? coreHit / qCore.size : 0;
    const coreF1 =
      eCoreRecall + qCoreRecall > 0
        ? (2 * eCoreRecall * qCoreRecall) / (eCoreRecall + qCoreRecall)
        : 0;
    const allJaccard =
      eTokens.size + qTokens.size - allHit > 0
        ? allHit / (eTokens.size + qTokens.size - allHit)
        : 0;

    // Bonus if the question mentions the same key number (e.g. "7", "5", "6", "3", "9", "27000")
    const qNums = qNorm.match(/\b\d+\b/g) || [];
    const eNums = eNorm.match(/\b\d+\b/g) || [];
    const numMatch =
      eNums.length > 0 && qNums.some((n) => eNums.includes(n)) ? 0.1 : 0;

    const score = Math.min(1, coreF1 * 0.7 + allJaccard * 0.25 + numMatch);

    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }

  return best && bestScore >= 0.48 ? { entry: best, score: bestScore } : null;
}

/**
 * Fallback keyword extractor for custom questions that have `answer_guideline`
 * set in the Question Paper Builder (outside the 48-question bank).
 */
function extractKeywordsFromGuideline(guideline = "") {
  const raw = String(guideline || "").trim();
  if (!raw) return [];

  // Split by comma, semicolon, newline, or numbered bullets if structured
  const chunks = raw
    .split(/[\n;•|]+|,\s+(?=[A-Za-z0-9₹])/)
    .map((c) => c.trim())
    .filter((c) => c.length >= 2);

  const keywords = [];
  const seen = new Set();

  if (chunks.length >= 2) {
    for (const chunk of chunks) {
      // Strip numbering, parenthetical descriptions "(...)", and trailing ": explanation"
      const cleanedChunk = chunk
        .replace(/^\d+[.)]\s*/, "")
        .replace(/\([^)]*\)/g, "")
        .split(":")[0]
        .replace(/\.+$/, "")
        .trim();
      const norm = normalizeText(cleanedChunk);
      if (!norm) continue;
      const coreWords = norm
        .split(/\s+/)
        .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
      if (coreWords.length === 0) continue;

      const label = cleanedChunk.length <= 45 ? cleanedChunk : coreWords.slice(0, 4).join(" ");
      const key = norm;
      if (seen.has(key)) continue;
      seen.add(key);

      const terms = [norm];
      const coreJoined = coreWords.join(" ");
      if (coreWords.length >= 2) {
        terms.push(coreJoined);
        // Also allow matching the primary head word for "-oriented" / "-learning" / "course" phrases
        const headWords = coreWords.filter(
          (w) => !["oriented", "course", "courses", "learning", "program", "training"].includes(w)
        );
        if (headWords.length >= 1) terms.push(headWords.join(" "));
      }
      if (coreWords.length === 1) terms.push(coreWords[0]);

      keywords.push({
        label,
        terms: [...new Set(terms)],
      });
    }
  }

  // If still empty or single sentence, extract distinct meaningful tokens
  if (keywords.length === 0) {
    const tokens = normalizeForNumbers(raw)
      .replace(/[,:;!?()[\]{}]/g, " ")
      .split(/\s+/)
      .filter((w) => (w.length >= 3 || /^\d+$/.test(w)) && !STOP_WORDS.has(w));
    for (const tok of tokens) {
      if (seen.has(tok)) continue;
      seen.add(tok);
      keywords.push({ label: tok, terms: [tok] });
      if (keywords.length >= 12) break;
    }
  }

  return keywords;
}

/**
 * Checks if a single keyword term matches the normalized candidate answer.
 */
function termMatchesAnswer(term, ansNorm, ansNumNorm) {
  const t = normalizeText(term);
  const tNum = normalizeForNumbers(term);
  if (!t && !tNum) return false;

  // For short terms (<= 3 chars like "no", "ra", "co", "js", "ml", "hr", "gl", "aa", "mm", "ai", "2k")
  // use word boundaries so they don't match substrings of unrelated words.
  if (tNum.length <= 3 && !tNum.includes(" ")) {
    const escaped = tNum.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i");
    return regex.test(ansNumNorm);
  }

  // Direct substring match (works for phrases and numbers like "21500", "power bi", "careerfast")
  if (tNum && ansNumNorm.includes(tNum)) return true;
  if (t && ansNorm.includes(t)) return true;

  // Handle hyphens / slashes normalized to spaces
  const tSpaced = t.replace(/[-/]/g, " ").replace(/\s+/g, " ").trim();
  const ansSpaced = ansNorm.replace(/[-/]/g, " ").replace(/\s+/g, " ").trim();
  if (tSpaced.length > 3 && ansSpaced.includes(tSpaced)) return true;

  return false;
}

/**
 * Evaluates a single written answer against the keyword bank or question's `answer_guideline`.
 */
function evaluateWrittenAnswer({
  questionText = "",
  writtenAnswer = "",
  answerGuideline = "",
  maxMarks = 5,
}) {
  const max = Math.max(0, Number(maxMarks || 0));
  const rawAnswer = String(writtenAnswer || "").trim();

  // Check bank match first (handles curated synonyms even if answer_guideline is empty)
  const bankMatch = findBestBankMatch(questionText);
  let keywords = [];
  let source = null;
  let referenceAnswer = answerGuideline || "";
  let requireCount = null;

  // Always prefer the curated ANSWER_KEY_BANK keywords when the question matches,
  // even if answer_guideline has slightly different wording/parenthetical notes.
  if (bankMatch) {
    keywords = bankMatch.entry.keywords;
    source = "answer_key_bank";
    referenceAnswer = answerGuideline && String(answerGuideline).trim()
      ? answerGuideline
      : bankMatch.entry.answer;
    requireCount = bankMatch.entry.requireCount || null;
  } else if (answerGuideline && String(answerGuideline).trim()) {
    keywords = extractKeywordsFromGuideline(answerGuideline);
    source = "answer_guideline";
    referenceAnswer = answerGuideline;
  }

  // No answer key found anywhere → cannot auto-evaluate
  if (keywords.length === 0) {
    return {
      auto_evaluated: false,
      source: null,
      marks_awarded: 0,
      max_marks: max,
      match_percentage: 0,
      matched_keywords: [],
      missing_keywords: [],
      total_keywords: 0,
      reference_answer: referenceAnswer || null,
      evaluator_comment:
        "No answer key configured for auto-evaluation. Please evaluate manually.",
    };
  }

  // Blank candidate answer
  if (!rawAnswer) {
    return {
      auto_evaluated: true,
      source,
      marks_awarded: 0,
      max_marks: max,
      match_percentage: 0,
      matched_keywords: [],
      missing_keywords: keywords.map((k) => k.label),
      total_keywords: requireCount || keywords.length,
      reference_answer: referenceAnswer,
      evaluator_comment: `Auto-evaluated: 0/${requireCount || keywords.length} keywords matched (0%). No answer provided.`,
    };
  }

  const ansNorm = normalizeText(rawAnswer);
  const ansNumNorm = normalizeForNumbers(rawAnswer);

  const matched = [];
  const missing = [];

  for (const kw of keywords) {
    const isHit = kw.terms.some((term) =>
      termMatchesAnswer(term, ansNorm, ansNumNorm),
    );
    if (isHit) {
      matched.push(kw.label);
    } else {
      missing.push(kw.label);
    }
  }

  const denominator = requireCount
    ? Math.min(requireCount, keywords.length)
    : keywords.length;
  const effectiveMatched = Math.min(matched.length, denominator);
  const ratio = denominator > 0 ? effectiveMatched / denominator : 0;
  const matchPercentage = Math.round(ratio * 100);

  // Round awarded marks to nearest 0.5 for clean grading, clamped to [0, max]
  const rawScore = ratio * max;
  const roundedScore = Math.min(max, Math.max(0, Math.round(rawScore * 2) / 2));

  const parts = [
    `Auto-evaluated: ${effectiveMatched}/${denominator} keywords matched (${matchPercentage}%).`,
  ];
  if (matched.length > 0) parts.push(`Matched: ${matched.join(", ")}.`);
  if (missing.length > 0 && effectiveMatched < denominator) {
    parts.push(`Missing: ${missing.join(", ")}.`);
  }

  return {
    auto_evaluated: true,
    source,
    marks_awarded: roundedScore,
    max_marks: max,
    match_percentage: matchPercentage,
    matched_keywords: matched,
    missing_keywords: effectiveMatched >= denominator ? [] : missing,
    total_keywords: denominator,
    reference_answer: referenceAnswer,
    evaluator_comment: parts.join(" "),
  };
}

module.exports = {
  ANSWER_KEY_BANK,
  evaluateWrittenAnswer,
  findBestBankMatch,
  extractKeywordsFromGuideline,
};
