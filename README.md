Smart Resume Intelligence
AI-Powered Resume Screening & Candidate Ranking System
Project Description

Smart Resume Intelligence is an AI-powered web application designed to automate the resume screening process for recruiters and HR professionals. The system analyzes resumes, compares them with a job description using Artificial Intelligence, calculates candidate scores, ranks applicants, and presents the results through an interactive dashboard.

Instead of manually reviewing hundreds of resumes, recruiters can upload multiple resumes, paste a job description, and receive an AI-generated shortlist within seconds.

Problem Statement

Recruiters spend significant time manually reviewing resumes. This process is:

Time-consuming
Error-prone
Difficult to scale
Subjective
Inefficient for large hiring campaigns

This project solves these issues using AI-powered semantic analysis and automated candidate ranking.

 Objectives
Automate resume screening
Reduce hiring time
Improve candidate matching
Rank resumes using AI
Extract resume information automatically
Generate recruiter-friendly reports
Improve hiring accuracy
Target Users
HR Professionals
Recruiters
Talent Acquisition Teams
Startups
IT Companies
Placement Cells
Educational Institutions
 Key Features
 Resume Upload
Upload multiple resumes
Drag & Drop support
PDF support
DOCX support
TXT support
Batch processing (up to 50 resumes)
Job Description Input

Recruiter simply pastes:

Required Skills
Experience
Technologies
Responsibilities
 AI Resume Analysis

The system automatically extracts:

Candidate Name
Email Address
Phone Number
Skills
Education
Experience
Projects
Certifications
 Semantic Matching

Instead of matching only keywords, the system understands context using AI.

Example:

Job Description

React Developer with REST APIs and Tailwind CSS

Resume

Built frontend applications using React.js and API integration

AI understands these are highly related.

 Candidate Scoring

Each resume receives:

Overall Match Score
Skill Score
Experience Score
Education Score
Missing Skills
Confidence Score
 Candidate Ranking

The system sorts applicants from:

Highest Score

↓

Lowest Score

CSV Export

Recruiters can export:

Candidate Name
Match Score
Skills
Contact Details
Experience
⚠ Duplicate Detection

Detects duplicate resumes before processing.

 Progress Tracking

Displays:

Upload Progress
Parsing Progress
AI Analysis Progress
Estimated Time Remaining
 Dashboard

Displays:

Total Resumes Processed
AI Accuracy
Time Saved
Ranked Candidate List
Candidate Details
⚙ Technology Stack
Frontend
React 19
TypeScript
Tailwind CSS
TanStack Start
Vite
Backend
TanStack Server Functions
Artificial Intelligence
Google Gemini AI
Semantic Similarity
Resume Parsing
Skill Extraction
AI Ranking
Development Tools
Git
GitHub
VS Code
Lovable AI
 System Architecture
Recruiter
    │
    ▼
Enter Job Description
    │
    ▼
Upload Multiple Resumes
    │
    ▼
Resume Parser
    │
    ▼
Information Extraction
    │
    ▼
Gemini AI Analysis
    │
    ▼
Semantic Matching
    │
    ▼
Score Calculation
    │
    ▼
Candidate Ranking
    │
    ▼
Dashboard
    │
    ▼
CSV Export
 Working Flow
Start

↓

Paste Job Description

↓

Upload Resumes

↓

Resume Parsing

↓

Extract Candidate Information

↓

AI Matching

↓

Calculate Score

↓

Rank Candidates

↓

Display Dashboard

↓

Export CSV

↓

End
 Project Structure
Resume-Screening-System
│
├── src
│   ├── components
│   ├── routes
│   ├── lib
│   ├── hooks
│   ├── utils
│   ├── styles
│   └── assets
│
├── public
│
├── package.json
├── tsconfig.json
├── vite.config.ts
├── bun.lock
├── README.md
└── .gitignore
 Functional Modules
Module 1

Job Description Input

↓

Module 2

Resume Upload

↓

Module 3

Resume Parsing

↓

Module 4

AI Resume Matching

↓

Module 5

Candidate Ranking

↓

Module 6

Dashboard

↓

Module 7

CSV Export

 Performance Metrics
Resume Processing Speed
Match Accuracy
Time Saved
Candidate Ranking Accuracy
AI Confidence Score
 Security
Client-side file processing where applicable
No permanent resume storage (unless configured)
Secure AI API integration
Input validation
Duplicate detection
 Future Enhancements
User Authentication
Recruiter Dashboard
Candidate Login
ATS Compatibility Score
Resume Improvement Suggestions
AI Interview Questions
Interview Scheduling
Email Notifications
Cloud Database Integration
Analytics Dashboard
Multi-language Resume Support
 Advantages
Faster hiring
Reduced manual effort
Better candidate matching
AI-assisted decision making
Modern responsive interface
Easy CSV export
Supports multiple resumes
Scalable architecture
<img width="1868" height="1005" alt="image" src="https://github.com/user-attachments/assets/5cb9abb1-46b1-4ae2-bfca-920b10b096b1" />

 Developed By

Krishna Sahu
B.Tech – Artificial Intelligence & Data Science
