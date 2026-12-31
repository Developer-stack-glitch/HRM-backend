const OnlineTestModel = require("../models/OnlineTestModel");

const requireManagePermission = async (req, res) => {
  const ctx = await OnlineTestModel.getUserAssessmentContext(req.user?.id);
  if (!ctx.canManage) {
    res.status(403).send({
      message:
        "Access denied. 'Manage Assessments' permission is required for this action.",
    });
    return null;
  }
  return ctx;
};

const OnlineTestController = {
  getDashboardStats: async (req, res) => {
    try {
      const authCtx = await OnlineTestModel.getUserAssessmentContext(
        req.user?.id,
      );
      const { start_date, end_date } = req.query || {};
      const data = await OnlineTestModel.getDashboardStats(authCtx, {
        start_date,
        end_date,
      });
      res.status(200).send({
        message: "Assessment dashboard stats fetched successfully",
        data,
      });
    } catch (error) {
      res.status(500).send({
        message: "Error fetching dashboard stats",
        details: error.message,
      });
    }
  },

  savePaper: async (req, res) => {
    try {
      const ctx = await requireManagePermission(req, res);
      if (!ctx) return;
      const data = await OnlineTestModel.savePaper(req.body);
      res.status(200).send({
        message: req.body.id
          ? "Question paper updated successfully"
          : "Question paper created successfully",
        data,
      });
    } catch (error) {
      res.status(400).send({
        message: error.message || "Error saving question paper",
        details: error.message,
      });
    }
  },

  getPapers: async (req, res) => {
    try {
      const ctx = await requireManagePermission(req, res);
      if (!ctx) return;
      const result = await OnlineTestModel.getPapers(req.query);
      res.status(200).send({
        message: "Question papers fetched successfully",
        data: result.data,
        pagination: result.pagination,
      });
    } catch (error) {
      res.status(500).send({
        message: "Error fetching question papers",
        details: error.message,
      });
    }
  },

  getPaperDetails: async (req, res) => {
    try {
      const ctx = await requireManagePermission(req, res);
      if (!ctx) return;
      const data = await OnlineTestModel.getPaperDetails(req.params.paperId);
      res.status(200).send({
        message: "Question paper details fetched successfully",
        data,
      });
    } catch (error) {
      res.status(404).send({
        message: error.message || "Question paper not found",
        details: error.message,
      });
    }
  },

  updatePaperStatus: async (req, res) => {
    try {
      const ctx = await requireManagePermission(req, res);
      if (!ctx) return;
      const { status } = req.body;
      const data = await OnlineTestModel.updatePaperStatus(
        req.params.paperId,
        status,
      );
      res.status(200).send({
        message: "Question paper status updated successfully",
        data,
      });
    } catch (error) {
      res.status(400).send({
        message: error.message || "Error updating paper status",
        details: error.message,
      });
    }
  },

  deletePaper: async (req, res) => {
    try {
      const ctx = await requireManagePermission(req, res);
      if (!ctx) return;
      const data = await OnlineTestModel.deletePaper(req.params.paperId);
      res.status(200).send({
        message: "Question paper deleted successfully",
        data,
      });
    } catch (error) {
      res.status(500).send({
        message: "Error deleting question paper",
        details: error.message,
      });
    }
  },

  duplicatePaper: async (req, res) => {
    try {
      const ctx = await requireManagePermission(req, res);
      if (!ctx) return;
      const { created_by, created_by_name } = req.body || {};
      const data = await OnlineTestModel.duplicatePaper(
        req.params.paperId,
        created_by,
        created_by_name,
      );
      res.status(200).send({
        message: "Question paper duplicated successfully",
        data,
      });
    } catch (error) {
      res.status(500).send({
        message: error.message || "Error duplicating question paper",
        details: error.message,
      });
    }
  },

  saveSection: async (req, res) => {
    try {
      const ctx = await requireManagePermission(req, res);
      if (!ctx) return;
      const data = await OnlineTestModel.saveSection(req.body);
      res.status(200).send({
        message: req.body.id
          ? "Section updated successfully"
          : "Section created successfully",
        data,
      });
    } catch (error) {
      res.status(400).send({
        message: error.message || "Error saving section",
        details: error.message,
      });
    }
  },

  reorderSections: async (req, res) => {
    try {
      const ctx = await requireManagePermission(req, res);
      if (!ctx) return;
      const { paper_id, section_ids } = req.body || {};
      const data = await OnlineTestModel.reorderSections(paper_id, section_ids);
      res.status(200).send({
        message: "Section order updated successfully",
        data,
      });
    } catch (error) {
      res.status(400).send({
        message: error.message || "Error reordering sections",
        details: error.message,
      });
    }
  },

  deleteSection: async (req, res) => {
    try {
      const ctx = await requireManagePermission(req, res);
      if (!ctx) return;
      const data = await OnlineTestModel.deleteSection(req.params.sectionId);
      res.status(200).send({
        message: "Section deleted successfully",
        data,
      });
    } catch (error) {
      res.status(500).send({
        message: "Error deleting section",
        details: error.message,
      });
    }
  },

  saveQuestion: async (req, res) => {
    try {
      const ctx = await requireManagePermission(req, res);
      if (!ctx) return;
      const data = await OnlineTestModel.saveQuestion(req.body);
      res.status(200).send({
        message: req.body.id
          ? "Question updated successfully"
          : "Question created successfully",
        data,
      });
    } catch (error) {
      res.status(400).send({
        message: error.message || "Error saving question",
        details: error.message,
      });
    }
  },

  reorderQuestions: async (req, res) => {
    try {
      const ctx = await requireManagePermission(req, res);
      if (!ctx) return;
      const { paper_id, section_id, question_ids } = req.body || {};
      const data = await OnlineTestModel.reorderQuestions(
        paper_id,
        section_id,
        question_ids,
      );
      res.status(200).send({
        message: "Question order updated successfully",
        data,
      });
    } catch (error) {
      res.status(400).send({
        message: error.message || "Error reordering questions",
        details: error.message,
      });
    }
  },

  deleteQuestion: async (req, res) => {
    try {
      const ctx = await requireManagePermission(req, res);
      if (!ctx) return;
      const data = await OnlineTestModel.deleteQuestion(req.params.questionId);
      res.status(200).send({
        message: "Question deleted successfully",
        data,
      });
    } catch (error) {
      res.status(500).send({
        message: "Error deleting question",
        details: error.message,
      });
    }
  },

  getAvailablePapersForUser: async (req, res) => {
    try {
      const authCtx = await OnlineTestModel.getUserAssessmentContext(
        req.user?.id,
      );
      const targetUserId = authCtx.crmUserId || req.query.crm_user_id;
      const data = await OnlineTestModel.getAvailablePapersForUser(targetUserId);
      res.status(200).send({
        message: "Available assessments fetched successfully",
        data,
      });
    } catch (error) {
      res.status(500).send({
        message: "Error fetching available assessments",
        details: error.message,
      });
    }
  },

  getPublicPapers: async (req, res) => {
    try {
      const data = await OnlineTestModel.getPublicPapers();
      res.status(200).send({
        message: "Public assessments fetched successfully",
        data,
      });
    } catch (error) {
      res.status(500).send({
        message: "Error fetching public assessments",
        details: error.message,
      });
    }
  },

  getPublicBranches: async (req, res) => {
    try {
      const result = await OnlineTestModel.getPublicBranches();
      res.status(200).send({
        message: "Branches fetched successfully",
        result,
      });
    } catch (error) {
      res.status(500).send({
        message: "Error fetching branches",
        details: error.message,
      });
    }
  },

  getPaperByTestCode: async (req, res) => {
    try {
      const data = await OnlineTestModel.getPaperByTestCode(req.params.testCode);
      res.status(200).send({
        message: "Assessment info fetched successfully",
        data,
      });
    } catch (error) {
      res.status(404).send({
        message: error.message || "Assessment not found",
        details: error.message,
      });
    }
  },

  startAttempt: async (req, res) => {
    try {
      const data = await OnlineTestModel.startAttempt(req.body);
      res.status(200).send({
        message: data.resumed
          ? "Resumed previous active attempt"
          : "Test attempt started successfully",
        data,
      });
    } catch (error) {
      res.status(400).send({
        message: error.message || "Unable to start assessment",
        details: error.message,
      });
    }
  },

  saveAnswer: async (req, res) => {
    try {
      const data = await OnlineTestModel.saveAnswer(req.body);
      res.status(200).send({
        message: "Answer saved",
        data,
      });
    } catch (error) {
      res.status(400).send({
        message: error.message || "Error saving answer",
        details: error.message,
      });
    }
  },

  trackTabSwitch: async (req, res) => {
    try {
      const data = await OnlineTestModel.trackTabSwitch(req.body.attempt_id);
      res.status(200).send({
        message: "Tab switch tracked",
        data,
      });
    } catch (error) {
      res.status(500).send({
        message: "Error tracking tab switch",
        details: error.message,
      });
    }
  },

  submitAttempt: async (req, res) => {
    try {
      const data = await OnlineTestModel.submitAttempt(req.body);
      res.status(200).send({
        message: "Assessment submitted successfully",
        data,
      });
    } catch (error) {
      res.status(400).send({
        message: error.message || "Error submitting assessment",
        details: error.message,
      });
    }
  },

  getAttempts: async (req, res) => {
    try {
      const authCtx = await OnlineTestModel.getUserAssessmentContext(
        req.user?.id,
      );
      const result = await OnlineTestModel.getAttempts(
        req.body || {},
        authCtx,
      );
      res.status(200).send({
        message: "Attempts fetched successfully",
        data: result.data,
        pagination: result.pagination,
      });
    } catch (error) {
      res.status(500).send({
        message: "Error fetching attempts",
        details: error.message,
      });
    }
  },

  getAttemptDetails: async (req, res) => {
    try {
      const authCtx = await OnlineTestModel.getUserAssessmentContext(
        req.user?.id,
      );
      const data = await OnlineTestModel.getAttemptDetails(
        req.params.attemptId,
        authCtx,
      );
      res.status(200).send({
        message: "Attempt details fetched successfully",
        data,
      });
    } catch (error) {
      res.status(error.statusCode || 404).send({
        message: error.message || "Attempt not found",
        details: error.message,
      });
    }
  },

  exportAttemptsQA: async (req, res) => {
    try {
      const ctx = await requireManagePermission(req, res);
      if (!ctx) return;
      const { attempt_ids } = req.body || {};
      const data = await OnlineTestModel.getAttemptsQAExport(attempt_ids);
      res.status(200).send({
        message: "Attempt questions and answers fetched successfully",
        data,
      });
    } catch (error) {
      res.status(500).send({
        message: "Error exporting attempt questions and answers",
        details: error.message,
      });
    }
  },

  autoEvaluateAttempt: async (req, res) => {
    try {
      const ctx = await requireManagePermission(req, res);
      if (!ctx) return;
      const data = await OnlineTestModel.autoEvaluateAttempt(
        req.params.attemptId,
        req.body || {},
      );
      res.status(200).send({
        message: data.saved
          ? "Written answers auto-evaluated & saved successfully"
          : "Written answers auto-evaluated successfully",
        data,
      });
    } catch (error) {
      res.status(400).send({
        message: error.message || "Error auto-evaluating written answers",
        details: error.message,
      });
    }
  },

  evaluateAttempt: async (req, res) => {
    try {
      const ctx = await requireManagePermission(req, res);
      if (!ctx) return;
      const data = await OnlineTestModel.evaluateAttempt(
        req.params.attemptId,
        req.body,
      );
      res.status(200).send({
        message: "Evaluation saved successfully",
        data,
      });
    } catch (error) {
      res.status(400).send({
        message: error.message || "Error saving evaluation",
        details: error.message,
      });
    }
  },

  grantExtraAttempt: async (req, res) => {
    try {
      const ctx = await requireManagePermission(req, res);
      if (!ctx) return;
      const data = await OnlineTestModel.grantExtraAttempt(req.body);
      res.status(200).send({
        message: "Extra attempt granted successfully",
        data,
      });
    } catch (error) {
      res.status(400).send({
        message: error.message || "Error granting extra attempt",
        details: error.message,
      });
    }
  },
};

module.exports = OnlineTestController;
