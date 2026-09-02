import dns from "dns";

dns.setServers([
  "8.8.8.8",
  "1.1.1.1",
]);
import express from "express";
import cors from "cors";
import "dotenv/config";

import { clerkMiddleware } from "@clerk/express";
import { connectDB } from "./config/db.js";

import doctorRouter from "./routes/doctorRouter.js";
import serviceRouter from "./routes/serviceRouter.js";
import appointmentRouter from "./routes/appointmentRouter.js";
import serviceAppointmentRouter from "./routes/serviceAppointmentRouter.js";

const app = express();

const PORT = process.env.PORT || 4000;

/* =====================================================
   CORS
===================================================== */

const allowedOrigins = [
  "http://localhost:5173",
  "http://localhost:5174",

  // Production frontend
  process.env.FRONTEND_URL,

  // Production admin
  process.env.ADMIN_URL,
].filter(Boolean);

console.log("Allowed CORS origins:", allowedOrigins);

app.use(
  cors({
    origin: function (origin, callback) {
      // Allow requests without origin
      // Example: Postman, Thunder Client, server-to-server
      if (!origin) {
        return callback(null, true);
      }

      // Exact allowed origin
      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      // Allow Vercel preview URLs
      if (
        origin.endsWith(".vercel.app") ||
        origin.includes("localhost")
      ) {
        return callback(null, true);
      }

      console.log("CORS blocked origin:", origin);

      return callback(
        new Error(`CORS blocked for origin: ${origin}`)
      );
    },

    credentials: true,

    methods: [
      "GET",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "OPTIONS",
    ],

    allowedHeaders: [
      "Content-Type",
      "Authorization",
    ],

    optionsSuccessStatus: 204,
  })
);

/* =====================================================
   MIDDLEWARE
===================================================== */

app.use(clerkMiddleware());

app.use(
  express.json({
    limit: "20mb",
  })
);

app.use(
  express.urlencoded({
    limit: "20mb",
    extended: true,
  })
);

/* =====================================================
   ROUTES
===================================================== */

app.use("/api/doctors", doctorRouter);

app.use("/api/services", serviceRouter);

app.use("/api/appointments", appointmentRouter);

app.use(
  "/api/service-appointments",
  serviceAppointmentRouter
);

/* =====================================================
   TEST ROUTE
===================================================== */

app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "MEDICARE API WORKING",
  });
});

app.post("/test", (req, res) => {
  res.status(200).json({
    success: true,
    message: "POST route working",
  });
});

/* =====================================================
   ERROR HANDLER
===================================================== */

app.use((err, req, res, next) => {
  console.error("SERVER ERROR:", err);

  if (err.message?.startsWith("CORS blocked")) {
    return res.status(403).json({
      success: false,
      message: err.message,
    });
  }

  return res.status(500).json({
    success: false,
    message: err.message || "Internal Server Error",
  });
});

/* =====================================================
   START SERVER
===================================================== */

const startServer = async () => {
  try {
    await connectDB();

    app.listen(PORT, "0.0.0.0", () => {
      console.log(
        `MEDICARE server running on port ${PORT}`
      );
    });
  } catch (error) {
    console.error(
      "❌ Failed to start MEDICARE server:",
      error
    );

    process.exit(1);
  }
};

startServer();