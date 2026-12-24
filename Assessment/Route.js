const express = require("express");
const router = express.Router();
const { verifyToken } = require("../validation/Validation");
const LoginController = require("../controller/LoginController");
const UserController = require("../controller/UserController");
const TrainerController = require("../controller/TrainerController");
const LeadController = require("../controller/LeadController");
const FollowupController = require("../controller/FollowupController");
const PaymentController = require("../controller/PaymentController");
const EmailController = require("../controller/EmailController");
const CustomerController = require("../controller/CustomerController");
const PageAccessController = require("../controller/PageAccessController");
const DashboardController = require("../controller/DashboardController");
const BulkSearchController = require("../controller/BulkSearchController");
const ServerController = require("../controller/ServerController");
const NotificationController = require("../controller/NotificationController");
const ReportController = require("../controller/ReportsController");
const TemplateController = require("../controller/EmailTemplateController");
const trainerPaymentController = require("../controller/TrainerPaymentController");
const BatchController = require("../controller/BatchController");
const TicketController = require("../controller/TicketController");
const upload = require("../validation/UploadMiddleware");
const UploadController = require("../controller/UploadController");
const AdmissionController = require("../controller/AdmissionController");
const WhatsAppController = require("../controller/WhatsAppController");
const WhatsAppPlacementController = require("../controller/WhatsAppPlacementController");
const OnlineTestController = require("../controller/OnlineTestController");
const NewDashboardController = require("../controller/NewDashboardController");
router.post("/login", LoginController.login);

// User start
router.post("/addUser", UserController.addUser);
router.post("/getUsers", verifyToken, UserController.getUsers);
router.post("/getUsersByRoleId", verifyToken, UserController.getUsersByRoleId);
router.put("/updateUser", verifyToken, UserController.updateUser);
router.get("/getUserTrack", verifyToken, UserController.getUserTrack);
router.put("/changePassword", verifyToken, LoginController.changePassword);
// User end

// Trainer start
router.post("/getTechnologies", TrainerController.getTechnologies);
router.get("/getBatches", TrainerController.getBatches);
router.post("/addTrainer", verifyToken, TrainerController.addTrainer);
router.put("/updateTrainer", TrainerController.updateTrainer);
router.post("/getTrainers", verifyToken, TrainerController.getTrainers);
router.get("/getExperience", TrainerController.getExperience);
router.put("/updateStatus", verifyToken, TrainerController.updateStatus);
router.get("/getTrainerById", TrainerController.getTrainerById);
router.get(
  "/getTrainerHistory",
  verifyToken,
  TrainerController.getTrainerHistory,
);
// Trainer end

// Lead start
router.get("/getLeadType", verifyToken, LeadController.getLeadType);
router.get("/getStatus", verifyToken, LeadController.getStatus);
router.get("/getResponseStatus", verifyToken, LeadController.getResponseStatus);
router.get("/getBranches", verifyToken, LeadController.getBranches);
router.get("/getBatchTrack", LeadController.getBatchTrack);
router.post("/insertLead", verifyToken, LeadController.insertLead);
router.post("/getLeads", verifyToken, LeadController.getLeads);
router.post("/getLeadFollowUps", verifyToken, LeadController.getLeadFollowUps);
router.put("/updateFollowUp", verifyToken, LeadController.updateFollowUp);

// Follow-ups Module
router.post(
  "/getFollowupsDashboardData",
  verifyToken,
  FollowupController.getFollowupsDashboardData,
);
router.post(
  "/getLeadFollowupDetails",
  verifyToken,
  FollowupController.getLeadFollowupDetails,
);
router.put(
  "/quickUpdateFollowup",
  verifyToken,
  FollowupController.quickUpdateFollowup,
);
router.put("/updateLead", verifyToken, LeadController.updateLead);
router.post("/getLeadCount", verifyToken, LeadController.getLeadCount);
router.get("/getRegion", LeadController.getRegion);
router.get("/getLeadAction", LeadController.getLeadAction);
router.post("/websiteLead", LeadController.websiteLead);
router.post("/websiteLeadForClassroom", LeadController.websiteLeadForClassroom);
router.get("/getAllBranches", LeadController.getAllBranches);
router.post("/getWebsiteLead", LeadController.getWebsiteLead);
router.put("/updateJunkValue", verifyToken, LeadController.updateJunkValue);
router.put("/moveToTrash", verifyToken, LeadController.moveToTrash);
router.put("/assignLiveLead", verifyToken, LeadController.assignLiveLead);
router.put(
  "/updateLeadActivity",
  verifyToken,
  LeadController.updateLeadActivity,
);
// Lead end

// Payment start
router.get("/getPaymentModes", verifyToken, PaymentController.getPaymentModes);
router.post("/createPayment", verifyToken, PaymentController.createPayment);
router.put("/verifyPayment", verifyToken, PaymentController.verifyPayment);
router.put("/paymentReject", verifyToken, PaymentController.paymentReject);
router.put("/updatePayment", verifyToken, PaymentController.updatePayment);
router.put(
  "/updatePaymentMaster",
  verifyToken,
  PaymentController.updatePaymentMaster,
);
// Payment end

// Mail module start
router.post("/sendMail", verifyToken, EmailController.sendMail);
router.post("/sendCustomerMail", verifyToken, EmailController.sendCustomerMail);
router.post(
  "/sendCustomerCertificate",
  verifyToken,
  EmailController.sendCourseCertificate,
);
router.post("/sendWelcomeMail", EmailController.sendWelcomeMail);
router.post("/sendPaymentMail", EmailController.sendPaymentMail);
router.post("/sendInvoicePdf", EmailController.sendInvoicePdf);
router.post("/viewInvoicePdf", EmailController.viewInvoicePdf);
// Mail module end

// Customer module start
router.put("/updateCustomer", CustomerController.updateCustomer);
router.post("/getCustomers", verifyToken, CustomerController.getCustomers);
router.get("/getCustomerById", CustomerController.getCustomerById);
router.put("/verifyStudent", verifyToken, CustomerController.verifyStudent);
router.post(
  "/getPlacementSupport",
  verifyToken,
  CustomerController.getPlacementSupport,
);
router.post("/trainerAssign", verifyToken, CustomerController.trainerAssign);
router.put(
  "/updateTrainerCoordination",
  verifyToken,
  CustomerController.updateTrainerCoordination,
);
router.put("/verifyTrainer", verifyToken, CustomerController.verifyTrainer);
router.put("/rejectTrainer", verifyToken, CustomerController.rejectTrainer);
router.put("/updateCustomerStatus", CustomerController.updateCustomerStatus);
router.get(
  "/getClassSchedules",
  verifyToken,
  CustomerController.getClassSchedules,
);
router.put("/classSchedule", verifyToken, CustomerController.classSchedule);
router.put(
  "/updateClassGiong",
  verifyToken,
  CustomerController.updateClassGiong,
);

router.put("/updateReview", verifyToken, CustomerController.updateReview);
router.post("/insertCusTrack", CustomerController.insertCusTrack);
router.post("/pendingFeesList", verifyToken, PaymentController.pendingFeesList);
router.get("/getCusByTrainer", verifyToken, TrainerController.getCusByTrainer);
// Customer module end

router.post(
  "/getPendingFeesCount",
  verifyToken,
  PaymentController.getPendingFeesCount,
);
router.post(
  "/generateCertificate",
  verifyToken,
  CustomerController.generateCertificate,
);
router.post("/partPayment", verifyToken, PaymentController.partPayment);
router.post("/addTechnologies", verifyToken, TrainerController.addTechnologies);
router.get("/getCertificate", verifyToken, CustomerController.getCertificate);
router.get("/getAreas", LeadController.getAreas);
router.post("/insertArea", LeadController.insertArea);
router.get(
  "/getCustomerHistory",
  verifyToken,
  CustomerController.getCustomerHistory,
);

router.get("/getPermissions", PageAccessController.getPermissions);
router.get("/getRoles", verifyToken, PageAccessController.getRoles);
router.post("/insertRoles", verifyToken, PageAccessController.insertRoles);
router.put("/updateRole", verifyToken, PageAccessController.updateRole);
router.delete("/deleteRole", verifyToken, PageAccessController.deleteRole);
router.get("/getGroups", verifyToken, PageAccessController.getGroups);
router.post("/insertGroups", verifyToken, PageAccessController.insertGroups);
router.put("/updateGroup", verifyToken, PageAccessController.updateGroup);
router.delete("/deleteGroup", verifyToken, PageAccessController.deleteGroup);
router.get(
  "/getRolePermissions",
  verifyToken,
  PageAccessController.getRolePermissions,
);
router.get(
  "/getRolePermissionsById",
  PageAccessController.getRolePermissionsById,
);
router.post(
  "/insertRolePermissions",
  verifyToken,
  PageAccessController.insertRolePermissions,
);
router.post("/insertUserGroup", PageAccessController.insertUserGroup);
router.get("/getUserGroupById", PageAccessController.getUserGroupById);
router.post("/getUserPermissions", PageAccessController.getUserPermissions);
router.get("/getUsersDownline", PageAccessController.getUsersDownline);
router.put("/assignLead", verifyToken, LeadController.assignLead);
router.get("/checkEmailMblExists", LeadController.checkEmailMblExists);
router.post(
  "/getLeadCountByUser",
  verifyToken,
  LeadController.getLeadCountByUser,
);
router.post(
  "/getFollowupCountByUser",
  verifyToken,
  LeadController.getFollowupCountByUser,
);
router.get("/checkIsCustomerReg", CustomerController.checkIsCustomerReg);

// Dashboard module start
router.post("/getScoreBoard", verifyToken, DashboardController.getScoreBoard);
router.post("/getHRDashboard", verifyToken, DashboardController.getHRDashboard);
router.post("/getRADashboard", verifyToken, DashboardController.getRADashboard);
router.post(
  "/getTopPerformance",
  verifyToken,
  DashboardController.getTopPerforming,
);
// Dashboard module end
router.post("/addSkills", verifyToken, TrainerController.addSkills);
router.get("/getSkills", TrainerController.getSkills);
router.post(
  "/updatePageColumns",
  verifyToken,
  PageAccessController.updatePageColumns,
);
router.get("/getPageColumns", verifyToken, PageAccessController.getPageColumns);
router.post("/bulkSearch", BulkSearchController.bulkSearch);
router.post(
  "/getUserWiseScoreBoard",
  verifyToken,
  DashboardController.getUserWiseScoreBoard,
);
router.post(
  "/getUserWiseLeadCounts",
  verifyToken,
  DashboardController.getUserWiseLeadCounts,
);
router.post("/setTarget", verifyToken, UserController.setTarget);
router.get("/getAllDownlines", verifyToken, UserController.getAllDownlines);
router.post(
  "/getBranchWiseScoreBoard",
  verifyToken,
  DashboardController.getBranchWiseScoreBoard,
);
router.post(
  "/getBranchWiseLeadCounts",
  verifyToken,
  DashboardController.getBranchWiseLeadCounts,
);
router.post(
  "/getBranchWiseAnalysis",
  verifyToken,
  DashboardController.getBranchWiseAnalysis,
);
router.post(
  "/updateDashboardSettings",
  verifyToken,
  PageAccessController.updateDashboardSettings,
);
router.get(
  "/getDashboardCompounds",
  verifyToken,
  PageAccessController.getDashboardCompounds,
);
router.post(
  "/getServerRequest",
  verifyToken,
  ServerController.getServerRequest,
);
router.post("/awatingVerify", verifyToken, ServerController.awatingVerify);
router.post(
  "/reServerPurchased",
  verifyToken,
  ServerController.reServerPurchased,
);
router.put("/addAcknowledgeServer", ServerController.addAcknowledgeServer);
router.put(
  "/updateServerStatus",
  verifyToken,
  ServerController.updateServerStatus,
);
router.put("/serverPurchased", verifyToken, ServerController.serverPurchased);
router.post("/serverSummary", verifyToken, ServerController.serverSummary);
router.put("/serverIssued", verifyToken, ServerController.serverIssued);
router.post(
  "/insertServerTrack",
  verifyToken,
  ServerController.insertServerTrack,
);
router.get("/getServerHistory", verifyToken, ServerController.getServerHistory);
//notification
router.post("/save-token", NotificationController.registerToken);
router.post(
  "/send-notification",
  NotificationController.sendNotificationToUser,
);
router.get("/getNotifications", NotificationController.getNotifications);
router.put("/readNotification", NotificationController.readNotification);
router.get("/getAllUpline", verifyToken, UserController.getAllUpline);
router.post(
  "/downloadUserWiseLeads",
  verifyToken,
  DashboardController.downloadUserWiseLeads,
);
router.post(
  "/downloadUserWiseScoreBoard",
  verifyToken,
  DashboardController.downloadUserWiseScoreBoard,
);
router.post("/downloadLeads", verifyToken, LeadController.downloadLeads);
router.post(
  "/downloadLeadFollowUps",
  verifyToken,
  LeadController.downloadLeadFollowUps,
);

// Report module start
router.post(
  "/reportScoreBoard",
  verifyToken,
  ReportController.reportScoreBoard,
);
router.post(
  "/reportUserWiseScoreBoard",
  verifyToken,
  ReportController.reportUserWiseScoreBoard,
);
router.post(
  "/reportUserWiseLead",
  verifyToken,
  ReportController.reportUserWiseLead,
);
router.post(
  "/reportBranchWiseScoreBoard",
  verifyToken,
  ReportController.reportBranchWiseScoreBoard,
);
router.post(
  "/reportBranchWiseLeads",
  verifyToken,
  ReportController.reportBranchWiseLeads,
);
router.post(
  "/reportHRDashBoard",
  verifyToken,
  ReportController.reportHRDashBoard,
);
router.post(
  "/reportRADashBoard",
  verifyToken,
  ReportController.reportRADashBoard,
);
router.post(
  "/monthWiseCollection",
  verifyToken,
  ReportController.monthWiseCollection,
);
router.get("/globalFilter", verifyToken, LeadController.globalFilter);
router.post(
  "/reportUserWiseQuality",
  verifyToken,
  ReportController.reportUserWiseQuality,
);
// Report module end

// Email template module start
router.post("/addTemplate", verifyToken, TemplateController.addTemplate);
router.get("/getTemplates", verifyToken, TemplateController.getTemplates);
router.put("/updateTemplate", verifyToken, TemplateController.updateTemplate);
router.delete(
  "/deleteTemplate",
  verifyToken,
  TemplateController.deleteTemplate,
);
router.post("/emailSend", verifyToken, TemplateController.emailSend);
// Email template module end
router.post("/updateQuality", verifyToken, LeadController.updateQuality);
router.post(
  "/qualityLeadFollowUps",
  verifyToken,
  LeadController.qualityLeadFollowUps,
);
router.put(
  "/updateQualityFollowup",
  verifyToken,
  LeadController.updateQualityFollowup,
);
router.post(
  "/qualityProductivity",
  verifyToken,
  DashboardController.qualityProductivity,
);
router.put(
  "/updateTechnologies",
  verifyToken,
  TrainerController.updateTechnologies,
);
router.delete(
  "/deleteTechnologies/:id",
  verifyToken,
  TrainerController.deleteTechnologies,
);
router.post("/getJunkLeads", verifyToken, LeadController.getJunkLeads);
router.post(
  "/postSalePerformance",
  verifyToken,
  DashboardController.postSalePerformance,
);

router.post("/reportPostSale", verifyToken, ReportController.reportPostSale);

//whatsapp start
router.post(
  "/createWhatsAppTemplate",
  verifyToken,
  WhatsAppController.createTemplateConfig,
);
router.put(
  "/updateWhatsAppTemplate/:id",
  verifyToken,
  WhatsAppController.updateTemplateConfig,
);
router.delete(
  "/deleteWhatsAppTemplate/:id",
  verifyToken,
  WhatsAppController.deleteTemplateConfig,
);

router.get("/templates", verifyToken, WhatsAppController.getTemplateConfigs);
router.post(
  "/sendSingleWhatsappMessage",
  verifyToken,
  WhatsAppController.sendTemplateWhatsApp,
);
router.post(
  "/sendBulkWhatsappMessage",
  verifyToken,
  WhatsAppController.sendBulkTemplateWhatsApp,
);

// WhatsApp Campaign Tracking routes
router.get(
  "/whatsapp/campaigns/statistics",
  verifyToken,
  WhatsAppController.getCampaignStatistics,
);
router.get("/whatsapp/campaigns", verifyToken, WhatsAppController.getCampaigns);
router.get(
  "/whatsapp/campaigns/:id",
  verifyToken,
  WhatsAppController.getCampaignById,
);
router.get(
  "/whatsapp/campaigns/:id/messages",
  verifyToken,
  WhatsAppController.getCampaignMessages,
);
router.post(
  "/whatsapp/campaigns/:id/send-template",
  verifyToken,
  WhatsAppController.sendTemplateToCampaignMembers,
);
router.post(
  "/whatsapp/campaigns/send-followup",
  verifyToken,
  WhatsAppController.sendTemplateToCampaignMembers,
);
router.post(
  "/whatsapp/campaigns/simulate-status",
  verifyToken,
  WhatsAppController.simulateMessageStatus,
);
router.get("/whatsapp/webhook", WhatsAppController.verifyAiSensyWebhook);
router.post("/whatsapp/webhook", WhatsAppController.handleAiSensyWebhook);

//whatsapp end

// WhatsApp Placement Campaign Routes
router.post(
  "/whatsapp/placement/eligible-customers",
  verifyToken,
  WhatsAppPlacementController.getEligiblePlacementCustomers,
);
router.post(
  "/whatsapp/placement/send-single",
  verifyToken,
  WhatsAppPlacementController.sendSinglePlacementTemplateWhatsApp,
);
router.post(
  "/whatsapp/placement/send-bulk",
  verifyToken,
  WhatsAppPlacementController.sendBulkPlacementTemplateWhatsApp,
);
router.get(
  "/whatsapp/placement/campaigns/statistics",
  verifyToken,
  WhatsAppPlacementController.getPlacementCampaignStatistics,
);
router.get(
  "/whatsapp/placement/campaigns",
  verifyToken,
  WhatsAppPlacementController.getPlacementCampaigns,
);
router.get(
  "/whatsapp/placement/campaigns/:id",
  verifyToken,
  WhatsAppPlacementController.getPlacementCampaignById,
);
router.get(
  "/whatsapp/placement/campaigns/:id/messages",
  verifyToken,
  WhatsAppPlacementController.getPlacementCampaignMessages,
);
router.post(
  "/whatsapp/placement/campaigns/:id/send-template",
  verifyToken,
  WhatsAppPlacementController.sendTemplateToPlacementCampaignMembers,
);
router.post(
  "/whatsapp/placement/campaigns/send-followup",
  verifyToken,
  WhatsAppPlacementController.sendTemplateToPlacementCampaignMembers,
);
router.post(
  "/whatsapp/placement/campaigns/simulate-status",
  verifyToken,
  WhatsAppPlacementController.simulatePlacementMessageStatus,
);
router.get(
  "/whatsapp/placement/customers/:customer_id/template-status",
  verifyToken,
  WhatsAppPlacementController.getCustomerPlacementTemplateStatus,
);
router.get(
  "/whatsapp/placement/webhook",
  WhatsAppPlacementController.verifyAiSensyWebhook,
);
router.post(
  "/whatsapp/placement/webhook",
  WhatsAppPlacementController.handleAiSensyWebhook,
);
// WhatsApp Placement Campaign Routes end

router.post(
  "/getRegionWiseLeadCounts",
  verifyToken,
  DashboardController.getRegionWiseLeadCounts,
);
router.post(
  "/getRegionWiseScoreBoard",
  verifyToken,
  DashboardController.getRegionWiseScoreBoard,
);

router.post(
  "/getTopPerformingReport",
  verifyToken,
  ReportController.getTopPerformingReport,
);
router.post(
  "/getRegionWiseFinance",
  verifyToken,
  ReportController.getRegionWiseFinance,
);
router.post(
  "/getTransactionWiseReport",
  verifyToken,
  ReportController.getTransactionWiseReport,
);
router.put("/manualAssign", verifyToken, LeadController.manualAssign);
router.post("/getAssignedLeads", verifyToken, LeadController.getAssignedLeads);
router.put("/updateLeadStatus", verifyToken, LeadController.updateLeadStatus);
router.post(
  "/getUserwiseTransaction",
  verifyToken,
  ReportController.getUserwiseTransaction,
);
router.post(
  "/getPreSalesReportsCounts",
  verifyToken,
  ReportController.getPreSalesReportsCounts,
);
router.post(
  "/getPreSalesDetailsReportsCounts",
  verifyToken,
  ReportController.getPreSalesDetailsReportsCounts,
);
router.post(
  "/getAdmissionsReportsCounts",
  verifyToken,
  ReportController.getAdmissionsReportsCounts,
);
router.post(
  "/getAdmissionsDetailsReportsCounts",
  verifyToken,
  ReportController.getAdmissionsDetailsReportsCounts,
);
router.post(
  "/getCustomersReportsCounts",
  verifyToken,
  ReportController.getCustomersReportsCounts,
);
router.post(
  "/getCustomersDetailsReportsCounts",
  verifyToken,
  ReportController.getCustomersDetailsReportsCounts,
);
router.post(
  "/getAccountsReportsCounts",
  verifyToken,
  ReportController.getAccountsReportsCounts,
);
router.post(
  "/getAccountsDetailsReports",
  verifyToken,
  ReportController.getAccountsDetailsReports,
);
router.post(
  "/getTrainerPaymentsReportsCounts",
  verifyToken,
  ReportController.getTrainerPaymentsReportsCounts,
);

router.post(
  "/getTrainerPaymentsDetailsReportsCounts",
  verifyToken,
  ReportController.getTrainerPaymentsDetailsReportsCounts,
);

router.post(
  "/getServerReportsCounts",
  verifyToken,
  ReportController.getServerReportsCounts,
);
router.post(
  "/getServerDetailsReportsCounts",
  verifyToken,
  ReportController.getServerDetailsReportsCounts,
);
router.post(
  "/getTicketsReportsCounts",
  verifyToken,
  ReportController.getTicketsReportsCounts,
);
router.post(
  "/getTicketsDetailsReportsCounts",
  verifyToken,
  ReportController.getTicketsDetailsReportsCounts,
);
router.post(
  "/getNewDashboardData",
  verifyToken,
  NewDashboardController.getNewDashboardData,
);

router.post(
  "/getPreSalesReportsSummaryCounts",
  verifyToken,
  ReportController.getPreSalesReportsSummaryCounts,
);

//-------------trainer payment-------------------------
router.post("/getStudents", trainerPaymentController.getStudents);
router.post(
  "/requestPayment",
  verifyToken,
  trainerPaymentController.requestPayment,
);
router.put(
  "/rejectTrainerPaymentApproval",
  verifyToken,
  trainerPaymentController.rejectTrainerPaymentApproval,
);
router.put(
  "/rejectTrainerPayment",
  verifyToken,
  trainerPaymentController.rejectTrainerPayment,
);

router.post("/getPayments", verifyToken, trainerPaymentController.getPayments);

router.post(
  "/getTrainerPaymentBankSheet",
  verifyToken,
  trainerPaymentController.getTrainerPaymentBankSheet,
);

router.post(
  "/getTrainerBankAccounts",
  verifyToken,
  trainerPaymentController.getTrainerBankAccounts,
);

router.delete(
  "/deleteTrainerPayment",
  verifyToken,
  trainerPaymentController.deleteTrainerPayment,
);

router.put(
  "/financeJuniorApprove",
  verifyToken,
  trainerPaymentController.financeJuniorApprove,
);

router.post(
  "/updateTrainerPaymentStatus",
  verifyToken,
  trainerPaymentController.updateTrainerPaymentStatus,
);

router.post(
  "/approveTrainerPayment",
  verifyToken,
  trainerPaymentController.approveTrainerPaymentTransaction,
);

router.delete(
  "/deleteRequest",
  verifyToken,
  trainerPaymentController.deleteRequest,
);

router.put(
  "/updateTrainerPayment",
  verifyToken,
  trainerPaymentController.updateTrainerPayment,
);

router.put(
  "/updateStudentStatus",
  verifyToken,
  trainerPaymentController.updateStudentStatus,
);

// Batch module start
router.post("/createBatch", verifyToken, BatchController.createBatch);
router.post("/getCustomerBatches", verifyToken, BatchController.getBatches);
router.put("/updateBatch", verifyToken, BatchController.updateBatch);
router.delete("/deleteBatch", verifyToken, BatchController.deleteBatch);
router.put("/swapBatchToGroup", verifyToken, BatchController.swapBatchToGroup);
router.post("/batchStudents", verifyToken, BatchController.batchStudents);
// Batch module end

router.post("/getServerReport", verifyToken, ReportController.getServerReport);
router.post("/preCertificate", verifyToken, CustomerController.preCertificate);
router.post("/leadReEntry", verifyToken, LeadController.leadReEntry);
router.put(
  "/completeRequest",
  verifyToken,
  trainerPaymentController.completeRequest,
);

router.post("/validateEmail", TicketController.validateEmail);
router.post("/createTicket", TicketController.createTicket);
router.put("/updateTicket", TicketController.updateTicket);
router.post("/getTickets", TicketController.getTickets);
router.get("/getCategories", TicketController.getCategories);
router.get("/getSubCategories", TicketController.getSubCategories);
router.post("/ticketTrack", TicketController.ticketTrack);
router.get("/getTicketTracks", TicketController.getTicketTracks);
router.put("/updateTicketStatus", TicketController.updateTicketStatus);

router.post(
  "/insertCourse",
  upload.upload.fields([
    { name: "brouchures", maxCount: 1 },
    { name: "syllabus", maxCount: 1 },
  ]),
  UploadController.insertCourse,
);
router.put(
  "/updateCourse",
  upload.upload.fields([
    { name: "brouchures", maxCount: 1 },
    { name: "syllabus", maxCount: 1 },
  ]),
  UploadController.updateCourse,
);
router.delete("/delete-pdf/:course_id", UploadController.deletePDF);
router.post(
  "/pendingFeesListV1",
  verifyToken,
  PaymentController.pendingFeesListV1,
);
router.get(
  "/getPaymentHistory/:lead_id",
  verifyToken,
  PaymentController.getPaymentHistory,
);
router.post("/getCustomersV1", verifyToken, CustomerController.getCustomersV1);
router.put(
  "/updateCertificate",
  verifyToken,
  CustomerController.updateCertificate,
);
router.post(
  "/getRegionWiseAnalysis",
  verifyToken,
  DashboardController.getRegionWiseAnalysis,
);
router.post("/getTicketReport", verifyToken, ReportController.getTicketReport);

router.post("/sendLoginLink", verifyToken, EmailController.sendLoginLink);
router.get("/checkUserExists", UserController.checkUserExists);
router.post(
  "/getFollowUpAction",
  verifyToken,
  DashboardController.getFollowUpAction,
);

router.post(
  "/getWebsiteDashboard",
  verifyToken,
  DashboardController.getWebsiteDashboard,
);

router.post(
  "/candidateFeesHistory",
  verifyToken,
  ReportController.candidateFeesHistory,
);
router.post("/otpSend", CustomerController.otpSend);
router.post("/verifyOTP", CustomerController.verifyOTP);
router.post("/getHRUsers", verifyToken, UserController.getHRUsers);
router.post("/getMultiUsers", verifyToken, UserController.getMultiUsers);
router.post(
  "/regionReportDatewise",
  verifyToken,
  ReportController.regionReportDatewise,
);
router.post(
  "/getLeadSourceReport",
  verifyToken,
  ReportController.getLeadSourceReport,
);

router.post("/annualReport", verifyToken, ReportController.annualReport);
router.post(
  "/getMobileDashboard",
  verifyToken,
  DashboardController.getMobileDashboard,
);
router.post("/getLeadsV1", verifyToken, LeadController.getLeadsV1);
router.post("/getLeadsOnly", verifyToken, LeadController.getLeadsOnly);
router.get(
  "/getCommunicationStatus",
  verifyToken,
  LeadController.getCommunicationStatus,
);
router.get("/getContactMode", verifyToken, LeadController.getContactMode);
router.get(
  "/getLeadSubCategory",
  verifyToken,
  LeadController.getLeadSubCategory,
);
router.get("/getClassMode", verifyToken, LeadController.getClassMode);
router.get("/getLeadById", verifyToken, LeadController.getLeadById);
router.post(
  "/assignBranchManager",
  verifyToken,
  UserController.assignBranchManager,
);
router.put(
  "/updateBranchManager",
  verifyToken,
  UserController.updateBranchManager,
);
router.get("/getBranchManagers", verifyToken, UserController.getBranchManagers);
router.post("/addRegion", verifyToken, UserController.addRegion);
router.put("/updateRegion", verifyToken, UserController.updateRegion);
router.post("/addBranches", verifyToken, UserController.addBranches);
router.put("/updateBranches", verifyToken, UserController.updateBranches);
router.post("/acknowledgeLead", verifyToken, LeadController.acknowledgeLead);
router.post(
  "/requestPaymentV1",
  verifyToken,
  trainerPaymentController.requestPaymentV1,
);
router.get("/getPaymentById", trainerPaymentController.getPaymentById);
router.post("/requestForUnpaid", trainerPaymentController.requestForUnpaid);
router.post(
  "/insertTrainerPaymentDirectlyToPaid",
  trainerPaymentController.insertTrainerPaymentDirectlyToPaid,
);
router.get("/getTrainerBanks", trainerPaymentController.getTrainerBanks);
router.post(
  "/acknowledgeClassCompletion",
  trainerPaymentController.acknowledgeClassCompletion,
);

router.post(
  "/sendTrainerPaymentMail",
  verifyToken,
  EmailController.sendTrainerPaymentMail,
);

router.put("/moveToPaid", verifyToken, trainerPaymentController.moveToPaid);
router.get(
  "/getNonClaimBatches",
  verifyToken,
  trainerPaymentController.getNonClaimBatches,
);

router.put("/verifyReview", verifyToken, CustomerController.verifyReview);

router.put(
  "/updateCustomerTrainer",
  verifyToken,
  CustomerController.updateCustomerTrainer,
);
router.post("/viewPayslip", verifyToken, EmailController.viewPayslip);

router.post("/getAdmissions", verifyToken, AdmissionController.getAdmissions);
router.post("/recievedList", verifyToken, PaymentController.recievedList);
router.post("/feeHistory", verifyToken, PaymentController.feeHistory);
router.post("/refundList", verifyToken, PaymentController.refundList);
router.post(
  "/accountsOverallCounts",
  verifyToken,
  PaymentController.accountsOverallCounts,
);
router.post(
  "/addRefundCustomers",
  verifyToken,
  PaymentController.addRefundCustomers,
);
router.get(
  "/getRefundCustomer",
  verifyToken,
  PaymentController.getRefundCustomer,
);
router.get("/getBanks", verifyToken, PaymentController.getBanks);
router.post(
  "/revertCustomerPaymentTrans",
  verifyToken,
  PaymentController.revertCustomerPaymentTrans,
);
router.post(
  "/dormantToInterested",
  verifyToken,
  LeadController.dormantToInterested,
);
router.post("/leadSelfAssign", verifyToken, LeadController.leadSelfAssign);

// Online Test / Assessment Module Start
router.get(
  "/online-test/dashboard-stats",
  verifyToken,
  OnlineTestController.getDashboardStats,
);
router.post("/online-test/papers", verifyToken, OnlineTestController.savePaper);
router.get("/online-test/papers", verifyToken, OnlineTestController.getPapers);
router.get(
  "/online-test/papers/:paperId",
  verifyToken,
  OnlineTestController.getPaperDetails,
);
router.put(
  "/online-test/papers/:paperId/status",
  verifyToken,
  OnlineTestController.updatePaperStatus,
);
router.delete(
  "/online-test/papers/:paperId",
  verifyToken,
  OnlineTestController.deletePaper,
);
router.post(
  "/online-test/papers/:paperId/duplicate",
  verifyToken,
  OnlineTestController.duplicatePaper,
);
router.post(
  "/online-test/sections",
  verifyToken,
  OnlineTestController.saveSection,
);
router.put(
  "/online-test/sections/reorder",
  verifyToken,
  OnlineTestController.reorderSections,
);
router.delete(
  "/online-test/sections/:sectionId",
  verifyToken,
  OnlineTestController.deleteSection,
);
router.post(
  "/online-test/questions",
  verifyToken,
  OnlineTestController.saveQuestion,
);
router.put(
  "/online-test/questions/reorder",
  verifyToken,
  OnlineTestController.reorderQuestions,
);
router.delete(
  "/online-test/questions/:questionId",
  verifyToken,
  OnlineTestController.deleteQuestion,
);
router.get(
  "/online-test/available-for-user",
  verifyToken,
  OnlineTestController.getAvailablePapersForUser,
);
router.post(
  "/online-test/attempts/list",
  verifyToken,
  OnlineTestController.getAttempts,
);
router.post(
  "/online-test/attempts/export-qa",
  verifyToken,
  OnlineTestController.exportAttemptsQA,
);
router.get(
  "/online-test/attempts/:attemptId",
  verifyToken,
  OnlineTestController.getAttemptDetails,
);
router.post(
  "/online-test/attempts/:attemptId/evaluate",
  verifyToken,
  OnlineTestController.evaluateAttempt,
);
router.post(
  "/online-test/attempts/grant-extra",
  verifyToken,
  OnlineTestController.grantExtraAttempt,
);

// Public / Candidate & Test-Taking Routes (No CRM token required for interview candidates)
router.get(
  "/online-test/public/paper/:testCode",
  OnlineTestController.getPaperByTestCode,
);
router.post("/online-test/attempts/start", OnlineTestController.startAttempt);
router.post(
  "/online-test/attempts/save-answer",
  OnlineTestController.saveAnswer,
);
router.post(
  "/online-test/attempts/track-tab-switch",
  OnlineTestController.trackTabSwitch,
);
router.post("/online-test/attempts/submit", OnlineTestController.submitAttempt);
// Online Test / Assessment Module End

module.exports = router;
