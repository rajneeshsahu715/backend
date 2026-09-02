import express from "express";

import {
  clerkMiddleware,
  requireAuth,
} from "@clerk/express";

import {
  createServiceAppointment,
  confirmServicePayment,
  getServiceAppointments,
  getServiceAppointmentStats,
  getServiceAppointmentByPatient,
  getServiceAppointmentById,
  updateServiceAppointment,
  cancelServiceAppointment,
} from "../controllers/serviceAppointmentController.js";

const serviceAppointmentRouter = express.Router();

// -----------------------------------------
// Get all service appointments
// -----------------------------------------
serviceAppointmentRouter.get(
  "/",
  getServiceAppointments
);

// -----------------------------------------
// Confirm service payment
// -----------------------------------------
serviceAppointmentRouter.get(
  "/confirm",
  confirmServicePayment
);

// -----------------------------------------
// Get appointment statistics
// -----------------------------------------
serviceAppointmentRouter.get(
  "/stats",
  getServiceAppointmentStats
);

// -----------------------------------------
// Create service appointment
// -----------------------------------------
serviceAppointmentRouter.post(
  "/",
  clerkMiddleware(),
  requireAuth(),
  createServiceAppointment
);

// -----------------------------------------
// Get logged-in patient's appointments
// -----------------------------------------
serviceAppointmentRouter.get(
  "/me",
  clerkMiddleware(),
  requireAuth(),
  getServiceAppointmentByPatient
);

// -----------------------------------------
// Get appointment by ID
// -----------------------------------------
serviceAppointmentRouter.get(
  "/:id",
  getServiceAppointmentById
);

// -----------------------------------------
// Update appointment
// -----------------------------------------
serviceAppointmentRouter.put(
  "/:id",
  updateServiceAppointment
);

// -----------------------------------------
// Cancel appointment
// -----------------------------------------
serviceAppointmentRouter.post(
  "/:id/cancel",
  cancelServiceAppointment
);

export default serviceAppointmentRouter;