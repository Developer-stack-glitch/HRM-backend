const { pool } = require("../Config/dbConfig");
const { isUserAdmin } = require("../middleware/authMiddleware");
const { evaluateWrittenAnswer } = require("../utils/writtenAnswerEvaluator");

const getISTDateTime = () => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second}`;
};

const generateUniqueCode = (prefix) => {
  const randomPart = Math.random().toString(36).substring(2, 7).toUpperCase();
  const timePart = Date.now().toString(36).slice(-4).toUpperCase();
  return `${prefix}-${timePart}${randomPart}`;
};

const normalizePhone = (phone) => {
  if (!phone) return null;
  const trimmed = String(phone).trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length >= 10) return digits.slice(-10);
  return digits || trimmed;
};

const phoneNormalizeSql = (col) =>
  `RIGHT(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(TRIM(COALESCE(${col}, '')), ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), 10)`;

const OnlineTestModel = {
  // Resolve authenticated HRMS user's id and assessment management permission
  getUserAssessmentContext: async (jwtUserPkId) => {
    if (!jwtUserPkId) {
      return { crmUserId: null, canManage: false };
    }
    const [userRows] = await pool.query(
      `SELECT id, emp_id, role, name, employee_name, email, branch FROM users WHERE id = ? LIMIT 1`,
      [jwtUserPkId],
    );
    if (userRows.length === 0) {
      return { crmUserId: null, canManage: false };
    }
    const userRow = userRows[0];
    let canManage = isUserAdmin(userRow);

    if (!canManage && userRow.role) {
      const [permRows] = await pool.query(
        `SELECT permissions FROM role_permissions WHERE LOWER(role) = LOWER(?) LIMIT 1`,
        [userRow.role.trim()],
      );
      if (permRows.length > 0) {
        try {
          const parsed = JSON.parse(permRows[0].permissions || "[]");
          if (
            Array.isArray(parsed) &&
            (parsed.includes("manage_assessments") ||
              parsed.includes("assessments"))
          ) {
            canManage = true;
          }
        } catch {
          // ignore invalid JSON
        }
      }
    }

    return {
      crmUserId: String(userRow.id),
      empId: userRow.emp_id || null,
      userName: userRow.employee_name || userRow.name || "User",
      canManage,
    };
  },

  // Public branches list for candidate registration form
  getPublicBranches: async () => {
    const [rows] = await pool.query(
      `SELECT id, name FROM branches ORDER BY name ASC`,
    );
    return rows;
  },

  // Dashboard KPIs (Global for Managers, Own-Data Only for Regular CRM Users)
  getDashboardStats: async (
    authCtx = { canManage: false, crmUserId: null },
    dateFilter = {},
  ) => {
    const { start_date, end_date } = dateFilter || {};
    const buildDateClause = (colExpr) => {
      if (start_date && end_date) {
        return {
          sql: ` AND ${colExpr} >= ? AND ${colExpr} < DATE_ADD(?, INTERVAL 1 DAY)`,
          params: [start_date, end_date],
        };
      }
      if (start_date) {
        return {
          sql: ` AND ${colExpr} >= ? AND ${colExpr} < DATE_ADD(?, INTERVAL 1 DAY)`,
          params: [start_date, start_date],
        };
      }
      if (end_date) {
        return {
          sql: ` AND ${colExpr} < DATE_ADD(?, INTERVAL 1 DAY)`,
          params: [end_date],
        };
      }
      return { sql: "", params: [] };
    };

    const attemptDateCond = buildDateClause("COALESCE(submitted_at, started_at)");

    if (!authCtx.canManage) {
      const [[availStats]] = await pool.query(`
        SELECT COUNT(*) AS available_papers
        FROM test_papers
        WHERE status = 'published' AND audience_type IN ('both', 'crm_user')
      `);

      const [[myStats]] = await pool.query(
        `SELECT
          COUNT(*) AS my_attempts,
          SUM(CASE WHEN status IN ('submitted', 'auto_submitted') AND evaluation_status = 'pending_review' THEN 1 ELSE 0 END) AS my_pending_evaluations,
          SUM(CASE WHEN result_status = 'pass' THEN 1 ELSE 0 END) AS my_passed_count,
          SUM(CASE WHEN result_status IN ('pass', 'fail') THEN 1 ELSE 0 END) AS my_finalized_count
         FROM test_attempts
         WHERE participant_type = 'crm_user' AND crm_user_id = ?${attemptDateCond.sql}`,
        [String(authCtx.crmUserId || ""), ...attemptDateCond.params],
      );

      const finalized = Number(myStats.my_finalized_count || 0);
      const passed = Number(myStats.my_passed_count || 0);
      const passRate =
        finalized > 0 ? Number(((passed / finalized) * 100).toFixed(1)) : 0;

      return {
        available_papers: Number(availStats.available_papers || 0),
        total_papers: 0,
        published_papers: 0,
        draft_papers: 0,
        total_attempts: Number(myStats.my_attempts || 0),
        crm_user_attempts: Number(myStats.my_attempts || 0),
        candidate_attempts: 0,
        pending_evaluations: Number(myStats.my_pending_evaluations || 0),
        pass_rate: passRate,
      };
    }

    const [[[paperStats]], [[attemptStats]]] = await Promise.all([
      pool.query(
        `SELECT
          COUNT(*) AS total_papers,
          SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END) AS published_papers,
          SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END) AS draft_papers
        FROM test_papers`,
      ),
      pool.query(
        `SELECT
          COUNT(*) AS total_attempts,
          SUM(CASE WHEN participant_type = 'crm_user' THEN 1 ELSE 0 END) AS crm_user_attempts,
          SUM(CASE WHEN participant_type = 'candidate' THEN 1 ELSE 0 END) AS candidate_attempts,
          SUM(CASE WHEN status IN ('submitted', 'auto_submitted') AND evaluation_status = 'pending_review' THEN 1 ELSE 0 END) AS pending_evaluations,
          SUM(CASE WHEN result_status = 'pass' THEN 1 ELSE 0 END) AS passed_count,
          SUM(CASE WHEN result_status IN ('pass', 'fail') THEN 1 ELSE 0 END) AS finalized_count
        FROM test_attempts
        WHERE 1=1${attemptDateCond.sql}`,
        attemptDateCond.params,
      ),
    ]);

    const finalized = Number(attemptStats.finalized_count || 0);
    const passed = Number(attemptStats.passed_count || 0);
    const passRate =
      finalized > 0 ? Number(((passed / finalized) * 100).toFixed(1)) : 0;

    return {
      total_papers: Number(paperStats.total_papers || 0),
      published_papers: Number(paperStats.published_papers || 0),
      draft_papers: Number(paperStats.draft_papers || 0),
      total_attempts: Number(attemptStats.total_attempts || 0),
      crm_user_attempts: Number(attemptStats.crm_user_attempts || 0),
      candidate_attempts: Number(attemptStats.candidate_attempts || 0),
      pending_evaluations: Number(attemptStats.pending_evaluations || 0),
      pass_rate: passRate,
    };
  },

  // Create or Update a Question Paper
  savePaper: async (data) => {
    const {
      id,
      title,
      test_code,
      category,
      description,
      instructions,
      audience_type = "both",
      duration_minutes = 30,
      pass_percentage = 50,
      access_code = null,
      max_attempts = 1,
      show_result_immediately = 1,
      status = "draft",
      created_by = null,
      created_by_name = null,
    } = data;

    if (!title || !title.trim()) {
      throw new Error("Question paper title is required");
    }

    const cleanCode =
      test_code && test_code.trim()
        ? test_code
            .trim()
            .toUpperCase()
            .replace(/[^A-Z0-9_-]/g, "-")
        : generateUniqueCode("TEST");

    const nowIST = getISTDateTime();

    const resolvedMaxAttempts =
      max_attempts !== undefined &&
      max_attempts !== null &&
      max_attempts !== "" &&
      Number.isFinite(Number(max_attempts)) &&
      Number(max_attempts) >= 0
        ? Number(max_attempts)
        : 1;

    if (id) {
      const [existingCode] = await pool.query(
        `SELECT id FROM test_papers WHERE test_code = ? AND id <> ?`,
        [cleanCode, id],
      );
      if (existingCode.length > 0) {
        throw new Error("Test code already exists. Please use a unique code.");
      }

      await pool.query(
        `UPDATE test_papers
         SET title = ?,
             test_code = ?,
             category = ?,
             description = ?,
             instructions = ?,
             audience_type = ?,
             duration_minutes = ?,
             pass_percentage = ?,
             access_code = ?,
             max_attempts = ?,
             show_result_immediately = ?,
             status = ?,
             updated_at = ?
         WHERE id = ?`,
        [
          title.trim(),
          cleanCode,
          category || null,
          description || null,
          instructions || null,
          audience_type,
          Number(duration_minutes) || 30,
          Number(pass_percentage) || 50,
          access_code && access_code.trim() ? access_code.trim() : null,
          resolvedMaxAttempts,
          show_result_immediately ? 1 : 0,
          status,
          nowIST,
          id,
        ],
      );
      return { id, test_code: cleanCode };
    }

    const [existingCode] = await pool.query(
      `SELECT id FROM test_papers WHERE test_code = ?`,
      [cleanCode],
    );
    const finalCode =
      existingCode.length > 0 ? generateUniqueCode("TEST") : cleanCode;

    const [result] = await pool.query(
      `INSERT INTO test_papers (
        test_code, title, category, description, instructions,
        audience_type, duration_minutes, pass_percentage, access_code,
        max_attempts, show_result_immediately, status,
        created_by, created_by_name, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        finalCode,
        title.trim(),
        category || null,
        description || null,
        instructions || null,
        audience_type,
        Number(duration_minutes) || 30,
        Number(pass_percentage) || 50,
        access_code && access_code.trim() ? access_code.trim() : null,
        resolvedMaxAttempts,
        show_result_immediately ? 1 : 0,
        status,
        created_by || null,
        created_by_name || null,
        nowIST,
        nowIST,
      ],
    );

    // Create a default initial section so users can start adding questions right away
    await pool.query(
      `INSERT INTO test_sections (paper_id, title, description, section_order, created_at)
       VALUES (?, ?, ?, 1, ?)`,
      [result.insertId, "Section 1: General", "Default section", nowIST],
    );

    return { id: result.insertId, test_code: finalCode };
  },

  // List Question Papers with aggregate counts (supports optional server-side pagination)
  getPapers: async (filters = {}) => {
    const { search, status, audience_type, page, limit, all } = filters;
    const params = [];
    let whereClause = "WHERE 1=1";

    if (search && search.trim()) {
      whereClause +=
        " AND (p.title LIKE ? OR p.test_code LIKE ? OR p.category LIKE ?)";
      const likeVal = `%${search.trim()}%`;
      params.push(likeVal, likeVal, likeVal);
    }

    if (status && status !== "all") {
      whereClause += " AND p.status = ?";
      params.push(status);
    }

    if (audience_type && audience_type !== "all") {
      whereClause += " AND p.audience_type = ?";
      params.push(audience_type);
    }

    const baseSelect = `
      SELECT
        p.*,
        (SELECT COUNT(*) FROM test_sections s WHERE s.paper_id = p.id) AS section_count,
        (SELECT COUNT(*) FROM test_questions q WHERE q.paper_id = p.id) AS question_count,
        (SELECT COUNT(*) FROM test_questions q WHERE q.paper_id = p.id AND q.question_type = 'mcq') AS mcq_count,
        (SELECT COUNT(*) FROM test_questions q WHERE q.paper_id = p.id AND q.question_type = 'written') AS written_count,
        (SELECT COALESCE(SUM(q.marks), 0) FROM test_questions q WHERE q.paper_id = p.id) AS total_marks,
        (SELECT COUNT(*) FROM test_attempts a WHERE a.paper_id = p.id AND a.status IN ('submitted', 'auto_submitted')) AS attempt_count,
        (SELECT COUNT(*) FROM test_attempts a WHERE a.paper_id = p.id AND a.status IN ('submitted', 'auto_submitted') AND a.evaluation_status = 'pending_review') AS pending_review_count
      FROM test_papers p
      ${whereClause}
      ORDER BY p.created_at DESC
    `;

    const shouldPaginate =
      all !== true &&
      all !== "true" &&
      (page !== undefined || limit !== undefined);

    if (shouldPaginate) {
      const pageNumber = Math.max(1, parseInt(page, 10) || 1);
      const limitNumber = Math.max(1, Math.min(500, parseInt(limit, 10) || 10));
      const offset = (pageNumber - 1) * limitNumber;

      const countSql = `SELECT COUNT(*) AS total FROM test_papers p ${whereClause}`;
      const [[countRows], [rows]] = await Promise.all([
        pool.query(countSql, params),
        pool.query(`${baseSelect} LIMIT ? OFFSET ?`, [
          ...params,
          limitNumber,
          offset,
        ]),
      ]);

      const total = Number(countRows[0]?.total || 0);
      return {
        data: rows,
        pagination: {
          total,
          page: pageNumber,
          limit: limitNumber,
          totalPages: Math.ceil(total / limitNumber),
        },
      };
    }

    const [rows] = await pool.query(baseSelect, params);
    return {
      data: rows,
      pagination: {
        total: rows.length,
        page: 1,
        limit: rows.length || 10,
        totalPages: rows.length > 0 ? 1 : 0,
      },
    };
  },

  // Full Paper Details (Admin builder view — includes correct answers & guidelines)
  getPaperDetails: async (paperId) => {
    const [[paper]] = await pool.query(
      `SELECT * FROM test_papers WHERE id = ?`,
      [paperId],
    );
    if (!paper) {
      throw new Error("Question paper not found");
    }

    const [sections] = await pool.query(
      `SELECT * FROM test_sections WHERE paper_id = ? ORDER BY section_order ASC, id ASC`,
      [paperId],
    );

    const [questions] = await pool.query(
      `SELECT * FROM test_questions WHERE paper_id = ? ORDER BY section_id ASC, question_order ASC, id ASC`,
      [paperId],
    );

    const questionIds = questions.map((q) => q.id);
    let optionsByQuestion = {};

    if (questionIds.length > 0) {
      const [options] = await pool.query(
        `SELECT * FROM test_question_options WHERE question_id IN (?) ORDER BY option_order ASC, id ASC`,
        [questionIds],
      );
      options.forEach((opt) => {
        if (!optionsByQuestion[opt.question_id]) {
          optionsByQuestion[opt.question_id] = [];
        }
        optionsByQuestion[opt.question_id].push(opt);
      });
    }

    const sectionsWithQuestions = sections.map((sec) => {
      const secQuestions = questions
        .filter((q) => q.section_id === sec.id)
        .map((q) => ({
          ...q,
          options: optionsByQuestion[q.id] || [],
        }));
      const sectionMarks = secQuestions.reduce(
        (sum, q) => sum + Number(q.marks || 0),
        0,
      );
      return {
        ...sec,
        total_marks: sectionMarks,
        questions: secQuestions,
      };
    });

    const totalMarks = questions.reduce(
      (sum, q) => sum + Number(q.marks || 0),
      0,
    );

    return {
      ...paper,
      total_questions: questions.length,
      total_marks: totalMarks,
      sections: sectionsWithQuestions,
    };
  },

  updatePaperStatus: async (paperId, status) => {
    if (!["draft", "published", "closed"].includes(status)) {
      throw new Error("Invalid status");
    }
    if (status === "published") {
      const [[counts]] = await pool.query(
        `SELECT COUNT(*) AS q_count FROM test_questions WHERE paper_id = ?`,
        [paperId],
      );
      if (!counts || Number(counts.q_count) === 0) {
        throw new Error(
          "Please add at least one question before publishing this paper.",
        );
      }
    }

    const [res] = await pool.query(
      `UPDATE test_papers SET status = ?, updated_at = ? WHERE id = ?`,
      [status, getISTDateTime(), paperId],
    );
    return res.affectedRows;
  },

  deletePaper: async (paperId) => {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `DELETE a FROM test_attempt_answers a
         INNER JOIN test_attempts t ON t.id = a.attempt_id
         WHERE t.paper_id = ?`,
        [paperId],
      );
      await connection.query(`DELETE FROM test_attempts WHERE paper_id = ?`, [
        paperId,
      ]);
      await connection.query(
        `DELETE FROM test_attempt_overrides WHERE paper_id = ?`,
        [paperId],
      );
      await connection.query(
        `DELETE o FROM test_question_options o
         INNER JOIN test_questions q ON q.id = o.question_id
         WHERE q.paper_id = ?`,
        [paperId],
      );
      await connection.query(`DELETE FROM test_questions WHERE paper_id = ?`, [
        paperId,
      ]);
      await connection.query(`DELETE FROM test_sections WHERE paper_id = ?`, [
        paperId,
      ]);
      const [res] = await connection.query(
        `DELETE FROM test_papers WHERE id = ?`,
        [paperId],
      );
      await connection.commit();
      return res.affectedRows;
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  },

  // Duplicate Question Paper (with all sections, questions, options)
  duplicatePaper: async (paperId, createdBy, createdByName) => {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      const [[orig]] = await connection.query(
        `SELECT * FROM test_papers WHERE id = ?`,
        [paperId],
      );
      if (!orig) throw new Error("Original paper not found");

      const nowIST = getISTDateTime();
      const newCode = generateUniqueCode("TEST");
      const [paperInsert] = await connection.query(
        `INSERT INTO test_papers (
          test_code, title, category, description, instructions,
          audience_type, duration_minutes, pass_percentage, access_code,
          max_attempts, show_result_immediately, status,
          created_by, created_by_name, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)`,
        [
          newCode,
          `${orig.title} (Copy)`,
          orig.category,
          orig.description,
          orig.instructions,
          orig.audience_type,
          orig.duration_minutes,
          orig.pass_percentage,
          orig.access_code,
          orig.max_attempts,
          orig.show_result_immediately,
          createdBy || orig.created_by,
          createdByName || orig.created_by_name,
          nowIST,
          nowIST,
        ],
      );
      const newPaperId = paperInsert.insertId;

      const [sections] = await connection.query(
        `SELECT * FROM test_sections WHERE paper_id = ? ORDER BY section_order ASC, id ASC`,
        [paperId],
      );

      for (const sec of sections) {
        const [secInsert] = await connection.query(
          `INSERT INTO test_sections (paper_id, title, description, section_order, created_at) VALUES (?, ?, ?, ?, ?)`,
          [newPaperId, sec.title, sec.description, sec.section_order, nowIST],
        );
        const newSectionId = secInsert.insertId;

        const [questions] = await connection.query(
          `SELECT * FROM test_questions WHERE section_id = ? ORDER BY question_order ASC, id ASC`,
          [sec.id],
        );

        for (const q of questions) {
          const [qInsert] = await connection.query(
            `INSERT INTO test_questions (
              paper_id, section_id, question_type, question_text, code_snippet,
              marks, negative_marks, answer_guideline, word_limit, question_order, is_required, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              newPaperId,
              newSectionId,
              q.question_type,
              q.question_text,
              q.code_snippet,
              q.marks,
              q.negative_marks,
              q.answer_guideline,
              q.word_limit,
              q.question_order,
              q.is_required,
              nowIST,
            ],
          );
          const newQuestionId = qInsert.insertId;

          if (q.question_type === "mcq") {
            const [opts] = await connection.query(
              `SELECT * FROM test_question_options WHERE question_id = ? ORDER BY option_order ASC, id ASC`,
              [q.id],
            );
            for (const opt of opts) {
              await connection.query(
                `INSERT INTO test_question_options (question_id, option_text, is_correct, option_order)
                 VALUES (?, ?, ?, ?)`,
                [
                  newQuestionId,
                  opt.option_text,
                  opt.is_correct,
                  opt.option_order,
                ],
              );
            }
          }
        }
      }

      await connection.commit();
      return { id: newPaperId, test_code: newCode };
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  },

  // Create or Update Section
  saveSection: async (data) => {
    const { id, paper_id, title, description, section_order } = data;
    if (!paper_id || !title || !title.trim()) {
      throw new Error("Paper ID and Section Title are required");
    }

    if (id) {
      const hasExplicitOrder =
        section_order !== undefined &&
        section_order !== null &&
        section_order !== "" &&
        Number(section_order) > 0;
      await pool.query(
        `UPDATE test_sections SET title = ?, description = ?, section_order = COALESCE(?, section_order) WHERE id = ?`,
        [
          title.trim(),
          description || null,
          hasExplicitOrder ? Number(section_order) : null,
          id,
        ],
      );
      return { id };
    }

    const [[maxOrder]] = await pool.query(
      `SELECT COALESCE(MAX(section_order), 0) AS max_order FROM test_sections WHERE paper_id = ?`,
      [paper_id],
    );
    const nextOrder = section_order || Number(maxOrder.max_order) + 1;

    const [res] = await pool.query(
      `INSERT INTO test_sections (paper_id, title, description, section_order, created_at) VALUES (?, ?, ?, ?, ?)`,
      [
        paper_id,
        title.trim(),
        description || null,
        nextOrder,
        getISTDateTime(),
      ],
    );
    return { id: res.insertId };
  },

  reorderSections: async (paperId, sectionIds) => {
    const cleanPaperId = Number(paperId);
    const ids = Array.isArray(sectionIds)
      ? sectionIds.map(Number).filter((n) => Number.isInteger(n) && n > 0)
      : [];
    if (!cleanPaperId || ids.length === 0) {
      throw new Error("Paper ID and section order list are required");
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const caseParts = ids.map(() => `WHEN ? THEN ?`).join(" ");
      const caseParams = [];
      ids.forEach((secId, index) => {
        caseParams.push(secId, index + 1);
      });
      const placeholders = ids.map(() => "?").join(", ");

      await connection.query(
        `UPDATE test_sections
         SET section_order = CASE id ${caseParts} ELSE section_order END
         WHERE paper_id = ? AND id IN (${placeholders})`,
        [...caseParams, cleanPaperId, ...ids],
      );
      await connection.query(
        `UPDATE test_papers SET updated_at = ? WHERE id = ?`,
        [getISTDateTime(), cleanPaperId],
      );
      await connection.commit();
      return { paper_id: cleanPaperId, section_ids: ids };
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  },

  deleteSection: async (sectionId) => {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `DELETE a FROM test_attempt_answers a
         INNER JOIN test_questions q ON q.id = a.question_id
         WHERE q.section_id = ?`,
        [sectionId],
      );
      await connection.query(
        `DELETE o FROM test_question_options o
         INNER JOIN test_questions q ON q.id = o.question_id
         WHERE q.section_id = ?`,
        [sectionId],
      );
      await connection.query(
        `DELETE FROM test_questions WHERE section_id = ?`,
        [sectionId],
      );
      const [res] = await connection.query(
        `DELETE FROM test_sections WHERE id = ?`,
        [sectionId],
      );
      await connection.commit();
      return res.affectedRows;
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  },

  // Create or Update Question (MCQ or Written)
  saveQuestion: async (data) => {
    const {
      id,
      paper_id,
      section_id,
      question_type = "mcq",
      question_text,
      code_snippet = null,
      marks = 1,
      negative_marks = 0,
      answer_guideline = null,
      word_limit = null,
      question_order,
      is_required = 0,
      options = [],
    } = data;

    if (!paper_id || !section_id || !question_text || !question_text.trim()) {
      throw new Error("Section and Question text are required");
    }

    if (!["mcq", "written"].includes(question_type)) {
      throw new Error("Invalid question type");
    }

    if (question_type === "mcq") {
      const validOptions = (options || []).filter(
        (o) => o.option_text && String(o.option_text).trim() !== "",
      );
      if (validOptions.length < 2) {
        throw new Error("MCQ question must have at least 2 options");
      }
      const hasCorrect = validOptions.some(
        (o) => Number(o.is_correct) === 1 || o.is_correct === true,
      );
      if (!hasCorrect) {
        throw new Error("Please mark one correct option for this MCQ");
      }
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      let questionId = id;

      if (questionId) {
        const hasExplicitQuestionOrder =
          question_order !== undefined &&
          question_order !== null &&
          question_order !== "" &&
          Number(question_order) > 0;
        await connection.query(
          `UPDATE test_questions
           SET section_id = ?,
               question_type = ?,
               question_text = ?,
               code_snippet = ?,
               marks = ?,
               negative_marks = ?,
               answer_guideline = ?,
               word_limit = ?,
               question_order = COALESCE(?, question_order),
               is_required = ?
           WHERE id = ?`,
          [
            section_id,
            question_type,
            question_text.trim(),
            code_snippet || null,
            Number(marks) || 1,
            Number(negative_marks) || 0,
            answer_guideline || null,
            word_limit ? Number(word_limit) : null,
            hasExplicitQuestionOrder ? Number(question_order) : null,
            is_required ? 1 : 0,
            questionId,
          ],
        );

        await connection.query(
          `DELETE FROM test_question_options WHERE question_id = ?`,
          [questionId],
        );
      } else {
        const [[maxOrder]] = await connection.query(
          `SELECT COALESCE(MAX(question_order), 0) AS max_order FROM test_questions WHERE section_id = ?`,
          [section_id],
        );
        const nextOrder = question_order || Number(maxOrder.max_order) + 1;

        const [insertRes] = await connection.query(
          `INSERT INTO test_questions (
            paper_id, section_id, question_type, question_text, code_snippet,
            marks, negative_marks, answer_guideline, word_limit, question_order, is_required, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            paper_id,
            section_id,
            question_type,
            question_text.trim(),
            code_snippet || null,
            Number(marks) || 1,
            Number(negative_marks) || 0,
            answer_guideline || null,
            word_limit ? Number(word_limit) : null,
            nextOrder,
            is_required ? 1 : 0,
            getISTDateTime(),
          ],
        );
        questionId = insertRes.insertId;
      }

      if (question_type === "mcq") {
        const validOptions = options.filter(
          (o) => o.option_text && String(o.option_text).trim() !== "",
        );
        for (let i = 0; i < validOptions.length; i++) {
          const opt = validOptions[i];
          await connection.query(
            `INSERT INTO test_question_options (question_id, option_text, is_correct, option_order)
             VALUES (?, ?, ?, ?)`,
            [
              questionId,
              String(opt.option_text).trim(),
              opt.is_correct ? 1 : 0,
              i + 1,
            ],
          );
        }
      }

      await connection.commit();
      return { id: questionId };
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  },

  reorderQuestions: async (paperId, sectionId, questionIds) => {
    const cleanPaperId = Number(paperId);
    const cleanSectionId = Number(sectionId);
    const ids = Array.isArray(questionIds)
      ? questionIds.map(Number).filter((n) => Number.isInteger(n) && n > 0)
      : [];
    if (!cleanPaperId || !cleanSectionId || ids.length === 0) {
      throw new Error(
        "Paper ID, Section ID, and question order list are required",
      );
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const caseParts = ids.map(() => `WHEN ? THEN ?`).join(" ");
      const caseParams = [];
      ids.forEach((qId, index) => {
        caseParams.push(qId, index + 1);
      });
      const placeholders = ids.map(() => "?").join(", ");

      await connection.query(
        `UPDATE test_questions
         SET question_order = CASE id ${caseParts} ELSE question_order END
         WHERE paper_id = ? AND section_id = ? AND id IN (${placeholders})`,
        [...caseParams, cleanPaperId, cleanSectionId, ...ids],
      );
      await connection.query(
        `UPDATE test_papers SET updated_at = ? WHERE id = ?`,
        [getISTDateTime(), cleanPaperId],
      );
      await connection.commit();
      return {
        paper_id: cleanPaperId,
        section_id: cleanSectionId,
        question_ids: ids,
      };
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  },

  deleteQuestion: async (questionId) => {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `DELETE FROM test_attempt_answers WHERE question_id = ?`,
        [questionId],
      );
      await connection.query(
        `DELETE FROM test_question_options WHERE question_id = ?`,
        [questionId],
      );
      const [res] = await connection.query(
        `DELETE FROM test_questions WHERE id = ?`,
        [questionId],
      );
      await connection.commit();
      return res.affectedRows;
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  },

  // Available Published Tests for Logged-In CRM Users (includes their own past attempts)
  getAvailablePapersForUser: async (crmUserId) => {
    const [papers] = await pool.query(
      `SELECT
        p.id, p.test_code, p.title, p.category, p.description, p.instructions,
        p.audience_type, p.duration_minutes, p.pass_percentage, p.max_attempts,
        p.show_result_immediately,
        CASE WHEN p.access_code IS NOT NULL AND p.access_code <> '' THEN 1 ELSE 0 END AS requires_access_code,
        (SELECT COUNT(*) FROM test_sections s WHERE s.paper_id = p.id) AS section_count,
        (SELECT COUNT(*) FROM test_questions q WHERE q.paper_id = p.id) AS question_count,
        (SELECT COUNT(*) FROM test_questions q WHERE q.paper_id = p.id AND q.question_type = 'mcq') AS mcq_count,
        (SELECT COUNT(*) FROM test_questions q WHERE q.paper_id = p.id AND q.question_type = 'written') AS written_count,
        (SELECT COALESCE(SUM(q.marks), 0) FROM test_questions q WHERE q.paper_id = p.id) AS total_marks
      FROM test_papers p
      WHERE p.status = 'published'
        AND p.audience_type IN ('both', 'crm_user')
      ORDER BY p.created_at DESC`,
    );

    if (!crmUserId || papers.length === 0) {
      return papers.map((p) => ({
        ...p,
        my_attempts: [],
        extra_attempts_granted: 0,
      }));
    }

    const [myAttempts] = await pool.query(
      `SELECT id, attempt_code, paper_id, status, evaluation_status, obtained_marks, total_marks,
              percentage, result_status, started_at, submitted_at, time_taken_seconds
       FROM test_attempts
       WHERE crm_user_id = ?
       ORDER BY started_at DESC`,
      [String(crmUserId)],
    );

    const [myOverrides] = await pool.query(
      `SELECT paper_id, COALESCE(SUM(extra_attempts), 0) AS extra_cnt
       FROM test_attempt_overrides
       WHERE participant_type = 'crm_user' AND crm_user_id = ?
       GROUP BY paper_id`,
      [String(crmUserId)],
    );

    const overridesByPaper = {};
    myOverrides.forEach((o) => {
      overridesByPaper[o.paper_id] = Number(o.extra_cnt || 0);
    });

    const attemptsByPaper = {};
    myAttempts.forEach((a) => {
      if (!attemptsByPaper[a.paper_id]) attemptsByPaper[a.paper_id] = [];
      attemptsByPaper[a.paper_id].push(a);
    });

    return papers.map((p) => ({
      ...p,
      my_attempts: attemptsByPaper[p.id] || [],
      extra_attempts_granted: overridesByPaper[p.id] || 0,
    }));
  },

  // Public Published Tests for Interview Candidates (never expose access_code)
  getPublicPapers: async () => {
    const [papers] = await pool.query(
      `SELECT
        p.id, p.test_code, p.title, p.category, p.description,
        p.audience_type, p.duration_minutes, p.pass_percentage,
        CASE WHEN p.access_code IS NOT NULL AND p.access_code <> '' THEN 1 ELSE 0 END AS requires_access_code,
        (SELECT COUNT(*) FROM test_sections s WHERE s.paper_id = p.id) AS section_count,
        (SELECT COUNT(*) FROM test_questions q WHERE q.paper_id = p.id) AS question_count,
        (SELECT COALESCE(SUM(q.marks), 0) FROM test_questions q WHERE q.paper_id = p.id) AS total_marks
      FROM test_papers p
      WHERE p.status = 'published'
        AND p.audience_type IN ('both', 'candidate')
      ORDER BY p.created_at DESC`,
    );
    return papers;
  },

  // Public Paper Info by Test Code (for direct shared candidate link)
  getPaperByTestCode: async (testCode) => {
    const [[paper]] = await pool.query(
      `SELECT
        p.id, p.test_code, p.title, p.category, p.description, p.instructions,
        p.audience_type, p.duration_minutes, p.pass_percentage, p.max_attempts,
        p.status, p.show_result_immediately,
        CASE WHEN p.access_code IS NOT NULL AND p.access_code <> '' THEN 1 ELSE 0 END AS requires_access_code,
        (SELECT COUNT(*) FROM test_questions q WHERE q.paper_id = p.id) AS question_count,
        (SELECT COUNT(*) FROM test_questions q WHERE q.paper_id = p.id AND q.question_type = 'mcq') AS mcq_count,
        (SELECT COUNT(*) FROM test_questions q WHERE q.paper_id = p.id AND q.question_type = 'written') AS written_count,
        (SELECT COALESCE(SUM(q.marks), 0) FROM test_questions q WHERE q.paper_id = p.id) AS total_marks
      FROM test_papers p
      WHERE UPPER(p.test_code) = UPPER(?)`,
      [String(testCode || "").trim()],
    );

    if (!paper) {
      throw new Error("Assessment not found or invalid test link.");
    }

    const [sections] = await pool.query(
      `SELECT
        s.id, s.title, s.description, s.section_order,
        (SELECT COUNT(*) FROM test_questions q WHERE q.section_id = s.id) AS question_count,
        (SELECT COALESCE(SUM(q.marks), 0) FROM test_questions q WHERE q.section_id = s.id) AS section_marks
       FROM test_sections s
       WHERE s.paper_id = ?
       ORDER BY s.section_order ASC, s.id ASC`,
      [paper.id],
    );

    return {
      ...paper,
      sections,
    };
  },

  // Helper to fetch sanitized test sections/questions (NO is_correct / NO answer_guideline)
  _getSanitizedPaperQuestions: async (paperId) => {
    const [sections] = await pool.query(
      `SELECT id, paper_id, title, description, section_order
       FROM test_sections
       WHERE paper_id = ?
       ORDER BY section_order ASC, id ASC`,
      [paperId],
    );

    const [questions] = await pool.query(
      `SELECT id, paper_id, section_id, question_type, question_text, code_snippet,
              marks, negative_marks, word_limit, question_order, is_required
       FROM test_questions
       WHERE paper_id = ?
       ORDER BY section_id ASC, question_order ASC, id ASC`,
      [paperId],
    );

    const qIds = questions.map((q) => q.id);
    const optionsByQ = {};
    if (qIds.length > 0) {
      const [options] = await pool.query(
        `SELECT id, question_id, option_text, option_order
         FROM test_question_options
         WHERE question_id IN (?)
         ORDER BY option_order ASC, id ASC`,
        [qIds],
      );
      options.forEach((o) => {
        if (!optionsByQ[o.question_id]) optionsByQ[o.question_id] = [];
        optionsByQ[o.question_id].push(o);
      });
    }

    return sections
      .map((sec) => {
        const secQuestions = questions
          .filter((q) => q.section_id === sec.id)
          .map((q) => ({
            ...q,
            options: optionsByQ[q.id] || [],
          }));
        return {
          ...sec,
          questions: secQuestions,
        };
      })
      .filter((sec) => sec.questions.length > 0);
  },

  _getExtraAttemptsCount: async (
    paperId,
    participantType,
    crmUserId,
    normalizedPhone,
  ) => {
    const [[row]] = await pool.query(
      participantType === "crm_user"
        ? `SELECT COALESCE(SUM(extra_attempts), 0) AS extra_cnt
           FROM test_attempt_overrides
           WHERE paper_id = ? AND participant_type = 'crm_user' AND crm_user_id = ?`
        : `SELECT COALESCE(SUM(extra_attempts), 0) AS extra_cnt
           FROM test_attempt_overrides
           WHERE paper_id = ? AND participant_type = 'candidate' AND ${phoneNormalizeSql("participant_phone")} = ?`,
      [
        paperId,
        participantType === "crm_user" ? String(crmUserId) : normalizedPhone,
      ],
    );
    return Number(row?.extra_cnt || 0);
  },

  // Start or Resume Test Attempt (for CRM User or Interview Candidate)
  startAttempt: async (data) => {
    const {
      paper_id,
      test_code,
      participant_type,
      crm_user_id,
      participant_name,
      participant_phone,
      branch_id = null,
      branch_name = null,
      applied_position,
      experience_years,
      access_code,
    } = data;

    if (!["crm_user", "candidate"].includes(participant_type)) {
      throw new Error("Invalid participant type");
    }

    const [[paper]] = await pool.query(
      paper_id
        ? `SELECT * FROM test_papers WHERE id = ?`
        : `SELECT * FROM test_papers WHERE UPPER(test_code) = UPPER(?)`,
      [paper_id || String(test_code || "").trim()],
    );

    if (!paper) {
      throw new Error("Question paper not found");
    }

    if (paper.status !== "published") {
      throw new Error("This assessment is currently not open for attempts.");
    }

    if (
      paper.audience_type !== "both" &&
      paper.audience_type !== participant_type
    ) {
      throw new Error(
        participant_type === "candidate"
          ? "This assessment is restricted to internal CRM users."
          : "This assessment is restricted to interview candidates.",
      );
    }

    if (paper.access_code && paper.access_code.trim() !== "") {
      if (!access_code || access_code.trim() !== paper.access_code.trim()) {
        throw new Error(
          "Invalid access code. Please check with the coordinator.",
        );
      }
    }

    let resolvedName = participant_name ? participant_name.trim() : null;
    let resolvedPhone = normalizePhone(participant_phone);
    let resolvedBranchId = branch_id ? Number(branch_id) : null;
    let resolvedBranchName = branch_name ? String(branch_name).trim() : null;

    if (participant_type === "candidate") {
      if (!resolvedName) {
        throw new Error("Full Name is required");
      }
      if (!resolvedPhone || resolvedPhone.length < 10) {
        throw new Error("Valid 10-digit Mobile Number is required");
      }
      if (!resolvedBranchId) {
        throw new Error("Branch is required");
      }
      const [[branchRow]] = await pool.query(
        `SELECT id, name FROM branches WHERE id = ? LIMIT 1`,
        [resolvedBranchId],
      );
      if (branchRow?.name) {
        resolvedBranchName = branchRow.name;
      }
    } else {
      if (!crm_user_id) {
        throw new Error("CRM User ID is required");
      }
      const [[crmRow]] = await pool.query(
        `SELECT
           COALESCE(NULLIF(u.employee_name, ''), u.name) AS user_name,
           COALESCE(NULLIF(u.off_contact_no, ''), u.per_contact_no) AS phone,
           u.branch AS branch_name
         FROM users u
         WHERE u.id = ?
         LIMIT 1`,
        [String(crm_user_id)],
      );
      if (crmRow) {
        resolvedName = crmRow.user_name || resolvedName || "Employee";
        resolvedPhone = resolvedPhone || normalizePhone(crmRow.phone);
        resolvedBranchName = crmRow.branch_name || resolvedBranchName;
      }
    }

    const nowIST = getISTDateTime();

    // Check if there is an active in_progress attempt to resume
    const [inProgressRows] = await pool.query(
      participant_type === "crm_user"
        ? `SELECT *, TIMESTAMPDIFF(SECOND, started_at, ?) AS elapsed_seconds
           FROM test_attempts
           WHERE paper_id = ? AND participant_type = 'crm_user' AND crm_user_id = ? AND status = 'in_progress'
           ORDER BY started_at DESC LIMIT 1`
        : `SELECT *, TIMESTAMPDIFF(SECOND, started_at, ?) AS elapsed_seconds
           FROM test_attempts
           WHERE paper_id = ? AND participant_type = 'candidate' AND ${phoneNormalizeSql("participant_phone")} = ? AND status = 'in_progress'
           ORDER BY started_at DESC LIMIT 1`,
      [
        nowIST,
        paper.id,
        participant_type === "crm_user" ? String(crm_user_id) : resolvedPhone,
      ],
    );

    const totalAllowedSeconds = Number(paper.duration_minutes) * 60;

    if (inProgressRows.length > 0) {
      const existingAttempt = inProgressRows[0];
      const elapsed = Math.max(0, Number(existingAttempt.elapsed_seconds || 0));
      const remainingSeconds = totalAllowedSeconds - elapsed;

      if (remainingSeconds > 3) {
        const [savedAnswers] = await pool.query(
          `SELECT question_id, selected_option_id, written_answer, is_marked_for_review
           FROM test_attempt_answers WHERE attempt_id = ?`,
          [existingAttempt.id],
        );
        const sections = await OnlineTestModel._getSanitizedPaperQuestions(
          paper.id,
        );
        return {
          attempt: existingAttempt,
          paper: {
            id: paper.id,
            test_code: paper.test_code,
            title: paper.title,
            category: paper.category,
            duration_minutes: paper.duration_minutes,
            pass_percentage: paper.pass_percentage,
            show_result_immediately: paper.show_result_immediately,
          },
          sections,
          saved_answers: savedAnswers,
          remaining_seconds: remainingSeconds,
          resumed: true,
        };
      } else {
        // Time already expired for old in-progress attempt — auto-submit it first
        await OnlineTestModel.submitAttempt({
          attempt_id: existingAttempt.id,
          auto_submitted: true,
          time_taken_seconds: totalAllowedSeconds,
          answers: [],
        });
      }
    }

    // Check max_attempts limit for completed attempts
    const [[attemptCountRow]] = await pool.query(
      participant_type === "crm_user"
        ? `SELECT COUNT(*) AS cnt FROM test_attempts
           WHERE paper_id = ? AND participant_type = 'crm_user' AND crm_user_id = ? AND status IN ('submitted', 'auto_submitted')`
        : `SELECT COUNT(*) AS cnt FROM test_attempts
           WHERE paper_id = ? AND participant_type = 'candidate' AND ${phoneNormalizeSql("participant_phone")} = ? AND status IN ('submitted', 'auto_submitted')`,
      [
        paper.id,
        participant_type === "crm_user" ? String(crm_user_id) : resolvedPhone,
      ],
    );

    const extraGranted = await OnlineTestModel._getExtraAttemptsCount(
      paper.id,
      participant_type,
      crm_user_id,
      resolvedPhone,
    );
    const allowedAttempts = Number(paper.max_attempts) + extraGranted;

    if (
      Number(paper.max_attempts) > 0 &&
      Number(attemptCountRow.cnt) >= allowedAttempts
    ) {
      throw new Error(
        `Maximum allowed attempts (${allowedAttempts}) already reached for this assessment. Please contact your manager if you need a retake.`,
      );
    }

    const [[qStats]] = await pool.query(
      `SELECT COUNT(*) AS total_questions, COALESCE(SUM(marks), 0) AS total_marks
       FROM test_questions WHERE paper_id = ?`,
      [paper.id],
    );

    if (Number(qStats.total_questions) === 0) {
      throw new Error("This question paper has no questions yet.");
    }

    const attemptCode = generateUniqueCode("ATT");
    const [insertRes] = await pool.query(
      `INSERT INTO test_attempts (
        attempt_code, paper_id, participant_type, crm_user_id,
        participant_name, participant_phone, branch_id, branch_name,
        applied_position, experience_years, status, evaluation_status,
        total_questions, total_marks, result_status, started_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'in_progress', 'pending_review', ?, ?, 'pending', ?)`,
      [
        attemptCode,
        paper.id,
        participant_type,
        participant_type === "crm_user" ? String(crm_user_id) : null,
        resolvedName || "CRM User",
        resolvedPhone,
        resolvedBranchId,
        resolvedBranchName,
        applied_position ? applied_position.trim() : null,
        experience_years ? String(experience_years).trim() : null,
        Number(qStats.total_questions),
        Number(qStats.total_marks),
        nowIST,
      ],
    );

    const [[newAttempt]] = await pool.query(
      `SELECT * FROM test_attempts WHERE id = ?`,
      [insertRes.insertId],
    );

    const sections = await OnlineTestModel._getSanitizedPaperQuestions(
      paper.id,
    );

    return {
      attempt: newAttempt,
      paper: {
        id: paper.id,
        test_code: paper.test_code,
        title: paper.title,
        category: paper.category,
        duration_minutes: paper.duration_minutes,
        pass_percentage: paper.pass_percentage,
        show_result_immediately: paper.show_result_immediately,
      },
      sections,
      saved_answers: [],
      remaining_seconds: totalAllowedSeconds,
      resumed: false,
    };
  },

  // Save single answer during test (upsert)
  saveAnswer: async (data) => {
    const {
      attempt_id,
      question_id,
      selected_option_id = null,
      written_answer = null,
      is_marked_for_review = 0,
    } = data;

    if (!attempt_id || !question_id) {
      throw new Error("Attempt ID and Question ID are required");
    }

    const [[attempt]] = await pool.query(
      `SELECT id, status FROM test_attempts WHERE id = ?`,
      [attempt_id],
    );
    if (!attempt) throw new Error("Attempt not found");
    if (attempt.status !== "in_progress") {
      throw new Error("This attempt has already been submitted.");
    }

    const [[question]] = await pool.query(
      `SELECT id, section_id, question_type, marks FROM test_questions WHERE id = ?`,
      [question_id],
    );
    if (!question) throw new Error("Question not found");

    const nowIST = getISTDateTime();
    await pool.query(
      `INSERT INTO test_attempt_answers (
        attempt_id, question_id, section_id, question_type,
        selected_option_id, written_answer, is_marked_for_review, max_marks, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        selected_option_id = VALUES(selected_option_id),
        written_answer = VALUES(written_answer),
        is_marked_for_review = VALUES(is_marked_for_review),
        updated_at = VALUES(updated_at)`,
      [
        attempt_id,
        question_id,
        question.section_id,
        question.question_type,
        question.question_type === "mcq" ? selected_option_id || null : null,
        question.question_type === "written" ? written_answer || null : null,
        is_marked_for_review ? 1 : 0,
        question.marks,
        nowIST,
      ],
    );

    return { saved: true };
  },

  trackTabSwitch: async (attemptId) => {
    if (!attemptId) return { ok: false };
    await pool.query(
      `UPDATE test_attempts
       SET tab_switch_count = tab_switch_count + 1
       WHERE id = ? AND status = 'in_progress'`,
      [attemptId],
    );
    const [[row]] = await pool.query(
      `SELECT tab_switch_count FROM test_attempts WHERE id = ?`,
      [attemptId],
    );
    return { tab_switch_count: row ? row.tab_switch_count : 0 };
  },

  // Submit & Auto-evaluate MCQs
  submitAttempt: async (data) => {
    const {
      attempt_id,
      answers = [],
      auto_submitted = false,
      time_taken_seconds = 0,
      tab_switch_count,
    } = data;

    if (!attempt_id) throw new Error("Attempt ID is required");

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      const [[attempt]] = await connection.query(
        `SELECT * FROM test_attempts WHERE id = ? FOR UPDATE`,
        [attempt_id],
      );
      if (!attempt) throw new Error("Test attempt not found");

      if (attempt.status !== "in_progress") {
        const [[alreadyUpdated]] = await connection.query(
          `SELECT a.*, p.title AS paper_title, p.show_result_immediately, p.pass_percentage
           FROM test_attempts a
           INNER JOIN test_papers p ON p.id = a.paper_id
           WHERE a.id = ?`,
          [attempt_id],
        );
        await connection.commit();
        return alreadyUpdated || attempt;
      }

      const [[paper]] = await connection.query(
        `SELECT * FROM test_papers WHERE id = ?`,
        [attempt.paper_id],
      );

      const [questions] = await connection.query(
        `SELECT * FROM test_questions WHERE paper_id = ?`,
        [attempt.paper_id],
      );
      const questionMap = {};
      questions.forEach((q) => {
        questionMap[q.id] = q;
      });

      const nowIST = getISTDateTime();

      // Bulk save any unsaved answers sent on submit
      if (Array.isArray(answers) && answers.length > 0) {
        for (const ans of answers) {
          const q = questionMap[ans.question_id];
          if (!q) continue;
          await connection.query(
            `INSERT INTO test_attempt_answers (
              attempt_id, question_id, section_id, question_type,
              selected_option_id, written_answer, is_marked_for_review, max_marks, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
              selected_option_id = VALUES(selected_option_id),
              written_answer = VALUES(written_answer),
              is_marked_for_review = VALUES(is_marked_for_review),
              updated_at = VALUES(updated_at)`,
            [
              attempt_id,
              q.id,
              q.section_id,
              q.question_type,
              q.question_type === "mcq" ? ans.selected_option_id || null : null,
              q.question_type === "written" ? ans.written_answer || null : null,
              ans.is_marked_for_review ? 1 : 0,
              q.marks,
              nowIST,
            ],
          );
        }
      }

      // Ensure every question has an answer row for clean evaluation & reporting
      const [existingAnswerRows] = await connection.query(
        `SELECT * FROM test_attempt_answers WHERE attempt_id = ?`,
        [attempt_id],
      );
      const existingMap = {};
      existingAnswerRows.forEach((r) => {
        existingMap[r.question_id] = r;
      });

      for (const q of questions) {
        if (!existingMap[q.id]) {
          await connection.query(
            `INSERT INTO test_attempt_answers (
              attempt_id, question_id, section_id, question_type, max_marks, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?)`,
            [attempt_id, q.id, q.section_id, q.question_type, q.marks, nowIST],
          );
        }
      }

      // Fetch correct options for all MCQ questions in this paper
      const [correctOptions] = await connection.query(
        `SELECT o.id, o.question_id
         FROM test_question_options o
         INNER JOIN test_questions q ON q.id = o.question_id
         WHERE q.paper_id = ? AND o.is_correct = 1`,
        [attempt.paper_id],
      );
      const correctOptionMap = {};
      correctOptions.forEach((co) => {
        correctOptionMap[co.question_id] = co.id;
      });

      const [allAnswers] = await connection.query(
        `SELECT * FROM test_attempt_answers WHERE attempt_id = ?`,
        [attempt_id],
      );

      let mcqScore = 0;
      let writtenScore = 0;
      let totalMarks = 0;
      let answeredCount = 0;
      let hasWrittenQuestions = false;
      let hasPendingWritten = false;

      for (const ans of allAnswers) {
        const q = questionMap[ans.question_id];
        if (!q) continue;

        const qMarks = Number(q.marks || 0);
        const qNegMarks = Number(q.negative_marks || 0);
        totalMarks += qMarks;

        if (q.question_type === "mcq") {
          let isCorrect = null;
          let awarded = 0;

          if (ans.selected_option_id) {
            answeredCount += 1;
            const correctId = correctOptionMap[q.id];
            if (Number(ans.selected_option_id) === Number(correctId)) {
              isCorrect = 1;
              awarded = qMarks;
            } else {
              isCorrect = 0;
              awarded = qNegMarks > 0 ? -qNegMarks : 0;
            }
          }

          mcqScore += awarded;

          await connection.query(
            `UPDATE test_attempt_answers
             SET is_correct = ?, max_marks = ?, marks_awarded = ?, is_evaluated = 1
             WHERE id = ?`,
            [isCorrect, qMarks, awarded, ans.id],
          );
        } else {
          hasWrittenQuestions = true;
          if (ans.written_answer && String(ans.written_answer).trim() !== "") {
            answeredCount += 1;
          }

          const evalResult = evaluateWrittenAnswer({
            questionText: q.question_text,
            writtenAnswer: ans.written_answer,
            answerGuideline: q.answer_guideline,
            maxMarks: qMarks,
          });

          if (evalResult.auto_evaluated) {
            writtenScore += Number(evalResult.marks_awarded || 0);
            await connection.query(
              `UPDATE test_attempt_answers
               SET max_marks = ?, marks_awarded = ?, evaluator_comment = ?, is_evaluated = 1
               WHERE id = ?`,
              [qMarks, evalResult.marks_awarded, evalResult.evaluator_comment, ans.id],
            );
          } else {
            hasPendingWritten = true;
            await connection.query(
              `UPDATE test_attempt_answers
               SET max_marks = ?, is_evaluated = 0
               WHERE id = ?`,
              [qMarks, ans.id],
            );
          }
        }
      }

      const finalMcqScore = Math.max(0, Number(mcqScore.toFixed(2)));
      const finalWrittenScore = Math.max(0, Number(writtenScore.toFixed(2)));
      const obtainedMarks = Math.max(
        0,
        Number((finalMcqScore + finalWrittenScore).toFixed(2)),
      );
      const percentage =
        totalMarks > 0
          ? Number(((obtainedMarks / totalMarks) * 100).toFixed(2))
          : 0;

      const evaluationStatus = hasPendingWritten
        ? "pending_review"
        : "auto_evaluated";
      const resultStatus = hasPendingWritten
        ? "pending"
        : percentage >= Number(paper.pass_percentage)
          ? "pass"
          : "fail";

      const finalStatus = auto_submitted ? "auto_submitted" : "submitted";
      const [[elapsedRow]] = await connection.query(
        `SELECT TIMESTAMPDIFF(SECOND, started_at, ?) AS elapsed_sec FROM test_attempts WHERE id = ?`,
        [nowIST, attempt_id],
      );
      const maxPaperSecs = Number(paper?.duration_minutes || 0) * 60;
      const serverElapsed = Math.max(
        0,
        maxPaperSecs > 0
          ? Math.min(maxPaperSecs, Number(elapsedRow?.elapsed_sec || 0))
          : Number(elapsedRow?.elapsed_sec || 0),
      );
      const clientElapsed = Number(time_taken_seconds) || 0;
      const finalTimeTaken =
        clientElapsed > 1
          ? maxPaperSecs > 0
            ? Math.min(maxPaperSecs, clientElapsed)
            : clientElapsed
          : serverElapsed || clientElapsed;

      await connection.query(
        `UPDATE test_attempts
         SET status = ?,
             evaluation_status = ?,
             total_questions = ?,
             answered_count = ?,
             total_marks = ?,
             mcq_score = ?,
             written_score = ?,
             obtained_marks = ?,
             percentage = ?,
             result_status = ?,
             time_taken_seconds = ?,
             tab_switch_count = COALESCE(?, tab_switch_count),
             submitted_at = ?
         WHERE id = ?`,
        [
          finalStatus,
          evaluationStatus,
          questions.length,
          answeredCount,
          totalMarks,
          finalMcqScore,
          finalWrittenScore,
          obtainedMarks,
          percentage,
          resultStatus,
          finalTimeTaken,
          typeof tab_switch_count === "number" ? tab_switch_count : null,
          nowIST,
          attempt_id,
        ],
      );

      const [[updatedAttempt]] = await connection.query(
        `SELECT a.*, p.title AS paper_title, p.show_result_immediately, p.pass_percentage
         FROM test_attempts a
         INNER JOIN test_papers p ON p.id = a.paper_id
         WHERE a.id = ?`,
        [attempt_id],
      );

      await connection.commit();

      // Hide auto-evaluated scores/result from the submitting user when immediate results are disabled
      if (updatedAttempt && Number(updatedAttempt.show_result_immediately) !== 1) {
        return {
          ...updatedAttempt,
          mcq_score: null,
          written_score: null,
          obtained_marks: null,
          percentage: null,
          result_status: "submitted",
        };
      }
      return updatedAttempt;
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  },

  // List Attempts for Admin / Reviewer Dashboard (or Own Attempts for Regular CRM Users)
  getAttempts: async (
    filters = {},
    authCtx = { canManage: false, crmUserId: null },
  ) => {
    const {
      paper_id,
      participant_type,
      evaluation_status,
      result_status,
      search,
      start_date,
      end_date,
      page,
      limit,
      all,
    } = filters;

    const params = [];
    let whereClause = "WHERE 1=1";

    if (!authCtx.canManage) {
      whereClause +=
        " AND a.participant_type = 'crm_user' AND a.crm_user_id = ?";
      params.push(String(authCtx.crmUserId || ""));
    }

    if (paper_id && paper_id !== "all") {
      whereClause += " AND a.paper_id = ?";
      params.push(paper_id);
    }

    if (authCtx.canManage && participant_type && participant_type !== "all") {
      whereClause += " AND a.participant_type = ?";
      params.push(participant_type);
    }

    if (evaluation_status && evaluation_status !== "all") {
      whereClause +=
        " AND a.status IN ('submitted', 'auto_submitted') AND a.evaluation_status = ?";
      params.push(evaluation_status);
    }

    if (result_status && result_status !== "all") {
      whereClause += " AND a.result_status = ?";
      params.push(result_status);
    }

    if (start_date && end_date) {
      whereClause +=
        " AND COALESCE(a.submitted_at, a.started_at) >= ? AND COALESCE(a.submitted_at, a.started_at) < DATE_ADD(?, INTERVAL 1 DAY)";
      params.push(start_date, end_date);
    } else if (start_date) {
      whereClause +=
        " AND COALESCE(a.submitted_at, a.started_at) >= ? AND COALESCE(a.submitted_at, a.started_at) < DATE_ADD(?, INTERVAL 1 DAY)";
      params.push(start_date, start_date);
    } else if (end_date) {
      whereClause +=
        " AND COALESCE(a.submitted_at, a.started_at) < DATE_ADD(?, INTERVAL 1 DAY)";
      params.push(end_date);
    }

    if (search && search.trim()) {
      whereClause +=
        " AND (a.participant_name LIKE ? OR a.participant_phone LIKE ? OR a.attempt_code LIKE ? OR p.title LIKE ? OR u.emp_id LIKE ? OR u.employee_name LIKE ? OR u.name LIKE ? OR u.branch LIKE ? OR cb.name LIKE ? OR a.branch_name LIKE ?)";
      const likeVal = `%${search.trim()}%`;
      params.push(
        likeVal,
        likeVal,
        likeVal,
        likeVal,
        likeVal,
        likeVal,
        likeVal,
        likeVal,
        likeVal,
        likeVal,
      );
    }

    const fromJoins = `
      FROM test_attempts a
      INNER JOIN test_papers p ON p.id = a.paper_id
      LEFT JOIN users u ON CAST(u.id AS CHAR) COLLATE utf8mb4_general_ci = a.crm_user_id COLLATE utf8mb4_general_ci AND a.participant_type = 'crm_user'
      LEFT JOIN branches cb ON cb.id = a.branch_id
      ${whereClause}
    `;

    const selectSql = `
      SELECT
        a.*,
        p.title AS paper_title,
        p.test_code,
        p.pass_percentage,
        p.duration_minutes,
        p.max_attempts,
        u.emp_id AS crm_view_user_id,
        COALESCE(NULLIF(u.employee_name, ''), u.name) AS crm_user_name,
        CASE
          WHEN a.participant_type = 'crm_user' THEN COALESCE(NULLIF(u.branch, ''), cb.name, a.branch_name)
          ELSE COALESCE(cb.name, a.branch_name)
        END AS resolved_branch_name,
        CASE
          WHEN a.participant_type = 'crm_user' THEN (
            SELECT COALESCE(SUM(o.extra_attempts), 0)
            FROM test_attempt_overrides o
            WHERE o.paper_id = a.paper_id
              AND o.participant_type = 'crm_user'
              AND o.crm_user_id = a.crm_user_id
          )
          ELSE (
            SELECT COALESCE(SUM(o.extra_attempts), 0)
            FROM test_attempt_overrides o
            WHERE o.paper_id = a.paper_id
              AND o.participant_type = 'candidate'
              AND ${phoneNormalizeSql("o.participant_phone")} = ${phoneNormalizeSql("a.participant_phone")}
          )
        END AS extra_attempts_granted
      ${fromJoins}
      ORDER BY COALESCE(a.submitted_at, a.started_at) DESC, a.id DESC
    `;

    const shouldPaginate =
      all !== true &&
      all !== "true" &&
      (page !== undefined || limit !== undefined);

    let rows;
    let pagination;

    if (shouldPaginate) {
      const pageNumber = Math.max(1, parseInt(page, 10) || 1);
      const limitNumber = Math.max(1, Math.min(500, parseInt(limit, 10) || 10));
      const offset = (pageNumber - 1) * limitNumber;

      const countSql = `SELECT COUNT(*) AS total ${fromJoins}`;
      const [[countRows], [pagedRows]] = await Promise.all([
        pool.query(countSql, params),
        pool.query(`${selectSql} LIMIT ? OFFSET ?`, [
          ...params,
          limitNumber,
          offset,
        ]),
      ]);

      const total = Number(countRows[0]?.total || 0);
      rows = pagedRows;
      pagination = {
        total,
        page: pageNumber,
        limit: limitNumber,
        totalPages: Math.ceil(total / limitNumber),
      };
    } else {
      const [allRows] = await pool.query(selectSql, params);
      rows = allRows;
      pagination = {
        total: allRows.length,
        page: 1,
        limit: allRows.length || 10,
        totalPages: allRows.length > 0 ? 1 : 0,
      };
    }

    return {
      data: rows.map((r) => ({
        ...r,
        branch_name: r.resolved_branch_name || r.branch_name || null,
      })),
      pagination,
    };
  },

  getAttemptsQAExport: async (attemptIds = []) => {
    const cleanIds = Array.isArray(attemptIds)
      ? [
          ...new Set(
            attemptIds.map(Number).filter((n) => Number.isInteger(n) && n > 0),
          ),
        ]
      : [];
    if (cleanIds.length === 0) return [];

    const idPlaceholders = cleanIds.map(() => "?").join(", ");
    const [attempts] = await pool.query(
      `SELECT
        a.id, a.attempt_code, a.paper_id, a.participant_type,
        a.crm_user_id, a.participant_name, a.participant_phone,
        p.title AS paper_title, p.test_code,
        u.emp_id AS crm_view_user_id,
        COALESCE(NULLIF(u.employee_name, ''), u.name) AS crm_user_name,
        CASE
          WHEN a.participant_type = 'crm_user' THEN COALESCE(NULLIF(u.branch, ''), cb.name, a.branch_name)
          ELSE COALESCE(cb.name, a.branch_name)
        END AS resolved_branch_name
       FROM test_attempts a
       INNER JOIN test_papers p ON p.id = a.paper_id
       LEFT JOIN users u ON CAST(u.id AS CHAR) COLLATE utf8mb4_general_ci = a.crm_user_id COLLATE utf8mb4_general_ci AND a.participant_type = 'crm_user'
       LEFT JOIN branches cb ON cb.id = a.branch_id
       WHERE a.id IN (${idPlaceholders})
       ORDER BY FIELD(a.id, ${idPlaceholders})`,
      [...cleanIds, ...cleanIds],
    );

    if (attempts.length === 0) return [];

    const paperIds = [...new Set(attempts.map((a) => a.paper_id))];
    const [[sections], [questions], [answers]] = await Promise.all([
      pool.query(
        `SELECT id, paper_id, title, section_order
         FROM test_sections
         WHERE paper_id IN (?)
         ORDER BY paper_id ASC, section_order ASC, id ASC`,
        [paperIds],
      ),
      pool.query(
        `SELECT id, paper_id, section_id, question_type, question_text,
                marks, answer_guideline, question_order
         FROM test_questions
         WHERE paper_id IN (?)
         ORDER BY paper_id ASC, section_id ASC, question_order ASC, id ASC`,
        [paperIds],
      ),
      pool.query(
        `SELECT attempt_id, question_id, selected_option_id, written_answer,
                is_correct, max_marks, marks_awarded, evaluator_comment, is_evaluated
         FROM test_attempt_answers
         WHERE attempt_id IN (?)`,
        [cleanIds],
      ),
    ]);

    const questionIds = questions.map((q) => q.id);
    const optionsByQuestion = new Map();
    if (questionIds.length > 0) {
      const [options] = await pool.query(
        `SELECT id, question_id, option_text, is_correct, option_order
         FROM test_question_options
         WHERE question_id IN (?)
         ORDER BY option_order ASC, id ASC`,
        [questionIds],
      );
      for (const opt of options) {
        let list = optionsByQuestion.get(opt.question_id);
        if (!list) {
          list = [];
          optionsByQuestion.set(opt.question_id, list);
        }
        list.push(opt);
      }
    }

    const sectionsByPaper = new Map();
    for (const sec of sections) {
      let list = sectionsByPaper.get(sec.paper_id);
      if (!list) {
        list = [];
        sectionsByPaper.set(sec.paper_id, list);
      }
      list.push(sec);
    }

    const questionsBySection = new Map();
    for (const q of questions) {
      let list = questionsBySection.get(q.section_id);
      if (!list) {
        list = [];
        questionsBySection.set(q.section_id, list);
      }
      list.push(q);
    }

    const answersByAttemptQuestion = new Map();
    for (const ans of answers) {
      answersByAttemptQuestion.set(`${ans.attempt_id}:${ans.question_id}`, ans);
    }

    const exportRows = [];
    for (const a of attempts) {
      const paperSections = sectionsByPaper.get(a.paper_id) || [];
      let qCounter = 0;

      for (const sec of paperSections) {
        const secQuestions = questionsBySection.get(sec.id) || [];
        for (const q of secQuestions) {
          qCounter += 1;
          const ans = answersByAttemptQuestion.get(`${a.id}:${q.id}`);
          const opts = optionsByQuestion.get(q.id) || [];

          let userAnswer = "";
          let expectedAnswer = "";
          let answerStatus = "Not Answered";

          if (q.question_type === "mcq") {
            const selectedOpt = opts.find(
              (o) => Number(o.id) === Number(ans?.selected_option_id),
            );
            userAnswer = selectedOpt ? selectedOpt.option_text : "Not Answered";
            expectedAnswer = opts
              .filter((o) => Number(o.is_correct) === 1)
              .map((o) => o.option_text)
              .join(", ");

            if (ans?.selected_option_id) {
              answerStatus =
                Number(ans.is_correct) === 1 ? "Correct" : "Incorrect";
            }
          } else {
            const writtenText = ans?.written_answer
              ? String(ans.written_answer).trim()
              : "";
            userAnswer = writtenText || "Not Answered";
            expectedAnswer = q.answer_guideline || "-";
            if (writtenText) {
              answerStatus =
                Number(ans?.is_evaluated) === 1
                  ? "Evaluated"
                  : "Pending Review";
            }
          }

          exportRows.push({
            attempt_id: a.id,
            attempt_code: a.attempt_code,
            paper_title: a.paper_title,
            test_code: a.test_code,
            participant_type:
              a.participant_type === "crm_user"
                ? "CRM User"
                : "Interview Candidate",
            user_id:
              a.participant_type === "crm_user"
                ? a.crm_view_user_id || "-"
                : "-",
            participant_name:
              a.participant_type === "crm_user"
                ? a.crm_user_name || a.participant_name
                : a.participant_name,
            branch_name: a.resolved_branch_name || "-",
            mobile_number: a.participant_phone || "-",
            section_title: sec.title,
            question_no: `Q${qCounter}`,
            question_type: q.question_type === "mcq" ? "MCQ" : "Written",
            question_text: q.question_text,
            user_answer: userAnswer,
            correct_or_key: expectedAnswer || "-",
            answer_status: answerStatus,
            marks_awarded: Number(ans?.marks_awarded || 0),
            max_marks: Number(ans?.max_marks || q.marks || 0),
            evaluator_comment: ans?.evaluator_comment || "-",
          });
        }
      }
    }

    return exportRows;
  },

  // Get Full Attempt Details for Evaluation & Answer Sheet Review
  getAttemptDetails: async (
    attemptId,
    authCtx = { canManage: true, crmUserId: null },
  ) => {
    const [[rawAttempt]] = await pool.query(
      `SELECT a.*,
              p.title AS paper_title, p.test_code, p.pass_percentage, p.duration_minutes, p.category, p.show_result_immediately,
              u.emp_id AS crm_view_user_id,
              COALESCE(NULLIF(u.employee_name, ''), u.name) AS crm_user_name,
              CASE
                WHEN a.participant_type = 'crm_user' THEN COALESCE(NULLIF(u.branch, ''), cb.name, a.branch_name)
                ELSE COALESCE(cb.name, a.branch_name)
              END AS resolved_branch_name
       FROM test_attempts a
       INNER JOIN test_papers p ON p.id = a.paper_id
       LEFT JOIN users u ON CAST(u.id AS CHAR) COLLATE utf8mb4_general_ci = a.crm_user_id COLLATE utf8mb4_general_ci AND a.participant_type = 'crm_user'
       LEFT JOIN branches cb ON cb.id = a.branch_id
       WHERE a.id = ?`,
      [attemptId],
    );
    if (!rawAttempt) throw new Error("Attempt not found");

    const attempt = {
      ...rawAttempt,
      branch_name:
        rawAttempt.resolved_branch_name || rawAttempt.branch_name || null,
    };

    if (
      !authCtx.canManage &&
      (attempt.participant_type !== "crm_user" ||
        String(attempt.crm_user_id) !== String(authCtx.crmUserId || ""))
    ) {
      const err = new Error(
        "Access denied. You can only view your own attempts.",
      );
      err.statusCode = 403;
      throw err;
    }

    const [sections] = await pool.query(
      `SELECT * FROM test_sections WHERE paper_id = ? ORDER BY section_order ASC, id ASC`,
      [attempt.paper_id],
    );

    const [questions] = await pool.query(
      `SELECT q.*,
              ans.id AS answer_id,
              ans.selected_option_id,
              ans.written_answer,
              ans.is_marked_for_review,
              ans.is_correct,
              ans.marks_awarded,
              ans.evaluator_comment,
              ans.is_evaluated
       FROM test_questions q
       LEFT JOIN test_attempt_answers ans
         ON ans.question_id = q.id AND ans.attempt_id = ?
       WHERE q.paper_id = ?
       ORDER BY q.section_id ASC, q.question_order ASC, q.id ASC`,
      [attemptId, attempt.paper_id],
    );

    const qIds = questions.map((q) => q.id);
    const optionsByQ = {};
    if (qIds.length > 0) {
      const [options] = await pool.query(
        `SELECT * FROM test_question_options WHERE question_id IN (?) ORDER BY option_order ASC, id ASC`,
        [qIds],
      );
      options.forEach((opt) => {
        if (!optionsByQ[opt.question_id]) optionsByQ[opt.question_id] = [];
        optionsByQ[opt.question_id].push(opt);
      });
    }

    const sectionData = sections
      .map((sec) => {
        const secQuestions = questions
          .filter((q) => q.section_id === sec.id)
          .map((q) => {
            if (!authCtx.canManage) {
              // For regular CRM users viewing their own attempt, hide evaluator guidelines,
              // auto-evaluation keyword comments, and raw answer keys
              const showKeys =
                Number(attempt.show_result_immediately) === 1 &&
                attempt.evaluation_status !== "pending_review";
              const isAutoEvalComment = /^Auto-evaluated:/i.test(
                String(q.evaluator_comment || "").trim(),
              );
              return {
                ...q,
                answer_guideline: null,
                evaluator_comment: isAutoEvalComment
                  ? null
                  : q.evaluator_comment,
                options: (optionsByQ[q.id] || []).map((opt) => ({
                  ...opt,
                  is_correct: showKeys ? opt.is_correct : 0,
                })),
              };
            }
            return {
              ...q,
              options: optionsByQ[q.id] || [],
            };
          });
        const sectionMaxMarks = secQuestions.reduce(
          (sum, q) => sum + Number(q.marks || 0),
          0,
        );
        const sectionObtained = secQuestions.reduce(
          (sum, q) => sum + Number(q.marks_awarded || 0),
          0,
        );
        return {
          ...sec,
          section_max_marks: sectionMaxMarks,
          section_obtained_marks: sectionObtained,
          questions: secQuestions,
        };
      })
      .filter((s) => s.questions.length > 0);

    return {
      attempt,
      sections: sectionData,
    };
  },

  // Auto-Evaluate Written Answers using keyword bank / answer_guideline
  autoEvaluateAttempt: async (attemptId, payload = {}) => {
    const {
      save = false,
      evaluated_by = null,
      evaluated_by_name = "Auto Evaluator",
    } = payload;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      const [[attempt]] = await connection.query(
        `SELECT a.*, p.pass_percentage
         FROM test_attempts a
         INNER JOIN test_papers p ON p.id = a.paper_id
         WHERE a.id = ? FOR UPDATE`,
        [attemptId],
      );
      if (!attempt) throw new Error("Attempt not found");

      const [writtenRows] = await connection.query(
        `SELECT q.id AS question_id, q.question_text, q.answer_guideline, q.marks,
                ans.id AS answer_id, ans.written_answer
         FROM test_questions q
         LEFT JOIN test_attempt_answers ans
           ON ans.question_id = q.id AND ans.attempt_id = ?
         WHERE q.paper_id = ? AND q.question_type = 'written'
         ORDER BY q.section_id ASC, q.question_order ASC, q.id ASC`,
        [attemptId, attempt.paper_id],
      );

      const results = [];
      let autoEvaluatedCount = 0;
      let unmatchedCount = 0;

      for (const row of writtenRows) {
        const evalRes = evaluateWrittenAnswer({
          questionText: row.question_text,
          writtenAnswer: row.written_answer,
          answerGuideline: row.answer_guideline,
          maxMarks: row.marks,
        });

        if (evalRes.auto_evaluated) {
          autoEvaluatedCount += 1;
        } else {
          unmatchedCount += 1;
        }

        results.push({
          question_id: row.question_id,
          question_text: row.question_text,
          ...evalRes,
        });

        if (save && evalRes.auto_evaluated) {
          if (row.answer_id) {
            await connection.query(
              `UPDATE test_attempt_answers
               SET marks_awarded = LEAST(GREATEST(?, 0), max_marks),
                   evaluator_comment = ?,
                   is_evaluated = 1
               WHERE id = ?`,
              [
                evalRes.marks_awarded,
                evalRes.evaluator_comment,
                row.answer_id,
              ],
            );
          }
        }
      }

      let updatedAttempt = null;
      if (save) {
        const [[scores]] = await connection.query(
          `SELECT
            COALESCE(SUM(CASE WHEN question_type = 'mcq' THEN marks_awarded ELSE 0 END), 0) AS mcq_score,
            COALESCE(SUM(CASE WHEN question_type = 'written' THEN marks_awarded ELSE 0 END), 0) AS written_score,
            COALESCE(SUM(max_marks), 0) AS total_marks
           FROM test_attempt_answers
           WHERE attempt_id = ?`,
          [attemptId],
        );

        const mcqScore = Number(scores.mcq_score || 0);
        const writtenScore = Number(scores.written_score || 0);
        const totalMarks = Number(
          scores.total_marks || attempt.total_marks || 0,
        );
        const obtainedMarks = Math.max(
          0,
          Number((mcqScore + writtenScore).toFixed(2)),
        );
        const percentage =
          totalMarks > 0
            ? Number(((obtainedMarks / totalMarks) * 100).toFixed(2))
            : 0;
        const evaluationStatus =
          unmatchedCount > 0 ? "pending_review" : "auto_evaluated";
        const resultStatus =
          unmatchedCount > 0
            ? "pending"
            : percentage >= Number(attempt.pass_percentage)
              ? "pass"
              : "fail";

        await connection.query(
          `UPDATE test_attempts
           SET mcq_score = ?,
               written_score = ?,
               obtained_marks = ?,
               total_marks = ?,
               percentage = ?,
               result_status = ?,
               evaluation_status = ?,
               evaluated_by = ?,
               evaluated_by_name = ?,
               evaluated_at = ?
           WHERE id = ?`,
          [
            mcqScore,
            writtenScore,
            obtainedMarks,
            totalMarks,
            percentage,
            resultStatus,
            evaluationStatus,
            evaluated_by || null,
            evaluated_by_name || "Auto Evaluator",
            getISTDateTime(),
            attemptId,
          ],
        );
      }

      await connection.commit();
      if (save) {
        updatedAttempt = await OnlineTestModel.getAttemptDetails(attemptId);
      }

      return {
        attempt_id: Number(attemptId),
        saved: Boolean(save),
        total_written: writtenRows.length,
        auto_evaluated_count: autoEvaluatedCount,
        unmatched_count: unmatchedCount,
        evaluations: results,
        details: updatedAttempt,
      };
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  },

  // Evaluate Written Answers & Finalize Attempt Score
  evaluateAttempt: async (attemptId, payload) => {
    const {
      evaluations = [],
      evaluator_remarks = null,
      evaluated_by = null,
      evaluated_by_name = null,
    } = payload;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      const [[attempt]] = await connection.query(
        `SELECT a.*, p.pass_percentage
         FROM test_attempts a
         INNER JOIN test_papers p ON p.id = a.paper_id
         WHERE a.id = ? FOR UPDATE`,
        [attemptId],
      );
      if (!attempt) throw new Error("Attempt not found");

      for (const item of evaluations) {
        const marks = Number(item.marks_awarded || 0);
        await connection.query(
          `UPDATE test_attempt_answers
           SET marks_awarded = LEAST(GREATEST(?, 0), max_marks),
               evaluator_comment = ?,
               is_evaluated = 1
           WHERE attempt_id = ? AND question_id = ? AND question_type = 'written'`,
          [marks, item.evaluator_comment || null, attemptId, item.question_id],
        );
      }

      const [[scores]] = await connection.query(
        `SELECT
          COALESCE(SUM(CASE WHEN question_type = 'mcq' THEN marks_awarded ELSE 0 END), 0) AS mcq_score,
          COALESCE(SUM(CASE WHEN question_type = 'written' THEN marks_awarded ELSE 0 END), 0) AS written_score,
          COALESCE(SUM(max_marks), 0) AS total_marks
         FROM test_attempt_answers
         WHERE attempt_id = ?`,
        [attemptId],
      );

      const mcqScore = Number(scores.mcq_score || 0);
      const writtenScore = Number(scores.written_score || 0);
      const totalMarks = Number(scores.total_marks || attempt.total_marks || 0);
      const obtainedMarks = Math.max(
        0,
        Number((mcqScore + writtenScore).toFixed(2)),
      );
      const percentage =
        totalMarks > 0
          ? Number(((obtainedMarks / totalMarks) * 100).toFixed(2))
          : 0;
      const resultStatus =
        percentage >= Number(attempt.pass_percentage) ? "pass" : "fail";

      await connection.query(
        `UPDATE test_attempts
         SET mcq_score = ?,
             written_score = ?,
             obtained_marks = ?,
             total_marks = ?,
             percentage = ?,
             result_status = ?,
             evaluation_status = 'evaluated',
             evaluated_by = ?,
             evaluated_by_name = ?,
             evaluated_at = ?,
             evaluator_remarks = ?
         WHERE id = ?`,
        [
          mcqScore,
          writtenScore,
          obtainedMarks,
          totalMarks,
          percentage,
          resultStatus,
          evaluated_by || null,
          evaluated_by_name || null,
          getISTDateTime(),
          evaluator_remarks || null,
          attemptId,
        ],
      );

      await connection.commit();
      return await OnlineTestModel.getAttemptDetails(attemptId);
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  },

  // Manager Grant Extra Attempt / Retake (supports single or multiple participants)
  grantExtraAttempt: async (data) => {
    const {
      paper_id,
      participant_type,
      crm_user_id = null,
      crm_user_ids = null,
      participant_phone = null,
      participant_phones = null,
      extra_attempts = 1,
      reason = null,
      granted_by = null,
      granted_by_name = null,
    } = data;

    if (!paper_id) throw new Error("Question paper is required");
    if (!["crm_user", "candidate"].includes(participant_type)) {
      throw new Error("Invalid participant type");
    }

    const cleanExtra = Math.max(1, Number(extra_attempts) || 1);
    const cleanReason = reason ? reason.trim() : null;
    const nowIST = getISTDateTime();

    if (participant_type === "crm_user") {
      const targetUserIds =
        Array.isArray(crm_user_ids) && crm_user_ids.length > 0
          ? [
              ...new Set(
                crm_user_ids.map((id) => String(id).trim()).filter(Boolean),
              ),
            ]
          : crm_user_id
            ? [String(crm_user_id).trim()]
            : [];

      if (targetUserIds.length === 0) {
        throw new Error("Please select at least one CRM User");
      }

      const insertedIds = [];
      for (const targetUserId of targetUserIds) {
        // Close any stuck in_progress attempts so the participant starts fresh
        const [stuckRows] = await pool.query(
          `SELECT id FROM test_attempts
           WHERE paper_id = ? AND participant_type = 'crm_user' AND crm_user_id = ? AND status = 'in_progress'`,
          [paper_id, targetUserId],
        );

        for (const row of stuckRows) {
          await OnlineTestModel.submitAttempt({
            attempt_id: row.id,
            auto_submitted: true,
            time_taken_seconds: 0,
            answers: [],
          });
        }

        const [insertRes] = await pool.query(
          `INSERT INTO test_attempt_overrides (
            paper_id, participant_type, crm_user_id, participant_phone,
            extra_attempts, reason, granted_by, granted_by_name, created_at
          ) VALUES (?, 'crm_user', ?, NULL, ?, ?, ?, ?, ?)`,
          [
            paper_id,
            targetUserId,
            cleanExtra,
            cleanReason,
            granted_by || null,
            granted_by_name || null,
            nowIST,
          ],
        );
        insertedIds.push(insertRes.insertId);
      }

      const totalExtra =
        targetUserIds.length === 1
          ? await OnlineTestModel._getExtraAttemptsCount(
              paper_id,
              "crm_user",
              targetUserIds[0],
              null,
            )
          : cleanExtra;

      return {
        id: insertedIds[0],
        ids: insertedIds,
        granted_count: targetUserIds.length,
        total_extra_granted: totalExtra,
      };
    }

    // Candidate flow (supports single or comma-separated / array of phone numbers)
    const rawPhones =
      Array.isArray(participant_phones) && participant_phones.length > 0
        ? participant_phones
        : String(participant_phone || "")
            .split(",")
            .map((p) => p.trim())
            .filter(Boolean);

    const targetPhones = [
      ...new Set(rawPhones.map((p) => normalizePhone(p)).filter(Boolean)),
    ];

    if (targetPhones.length === 0 || targetPhones.some((p) => p.length < 10)) {
      throw new Error("Valid Candidate Mobile Number is required");
    }

    const insertedIds = [];
    for (const phone of targetPhones) {
      const [stuckRows] = await pool.query(
        `SELECT id FROM test_attempts
         WHERE paper_id = ? AND participant_type = 'candidate' AND ${phoneNormalizeSql("participant_phone")} = ? AND status = 'in_progress'`,
        [paper_id, phone],
      );

      for (const row of stuckRows) {
        await OnlineTestModel.submitAttempt({
          attempt_id: row.id,
          auto_submitted: true,
          time_taken_seconds: 0,
          answers: [],
        });
      }

      const [insertRes] = await pool.query(
        `INSERT INTO test_attempt_overrides (
          paper_id, participant_type, crm_user_id, participant_phone,
          extra_attempts, reason, granted_by, granted_by_name, created_at
        ) VALUES (?, 'candidate', NULL, ?, ?, ?, ?, ?, ?)`,
        [
          paper_id,
          phone,
          cleanExtra,
          cleanReason,
          granted_by || null,
          granted_by_name || null,
          nowIST,
        ],
      );
      insertedIds.push(insertRes.insertId);
    }

    const totalExtra =
      targetPhones.length === 1
        ? await OnlineTestModel._getExtraAttemptsCount(
            paper_id,
            "candidate",
            null,
            targetPhones[0],
          )
        : cleanExtra;

    return {
      id: insertedIds[0],
      ids: insertedIds,
      granted_count: targetPhones.length,
      total_extra_granted: totalExtra,
    };
  },
};

module.exports = OnlineTestModel;
