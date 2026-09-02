import Appointment from "../models/Appointment.js";
import Doctor from "../models/doctor.js";
import dotenv from "dotenv";
import Stripe from "stripe";
import { getAuth, clerkClient } from "@clerk/express";

dotenv.config();

// --------------------------------------------------
// CONFIG
// --------------------------------------------------

const STRIPE_KEY = process.env.STRIPE_SECRET_KEY || null;
const FRONTEND_URL = process.env.FRONTEND_URL || null;
const MAJOR_ADMIN_ID = process.env.MAJOR_ADMIN_ID || null;

const stripe = STRIPE_KEY
  ? new Stripe(STRIPE_KEY)
  : null;

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

const safeNumber = (value) => {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return null;
  }

  const number = Number(value);

  return Number.isFinite(number)
    ? number
    : null;
};

const buildFrontendBase = (req) => {
  if (FRONTEND_URL) {
    return FRONTEND_URL.replace(/\/$/, "");
  }

  const origin =
    req.get("origin") ||
    req.get("referer") ||
    null;

  if (origin) {
    return origin.replace(/\/$/, "");
  }

  const host = req.get("host");

  if (host) {
    return `${req.protocol || "http"}://${host}`.replace(
      /\/$/,
      ""
    );
  }

  return null;
};

const resolveClerkUserId = (req) => {
  try {
    const auth = req.auth || {};

    const userId =
      auth?.userId ||
      auth?.user_id ||
      auth?.user?.id ||
      req.user?.id ||
      null;

    if (userId) {
      return userId;
    }

    try {
      const serverAuth = getAuth(req);

      return serverAuth?.userId || null;
    } catch (error) {
      return null;
    }
  } catch (error) {
    return null;
  }
};

// --------------------------------------------------
// GET ALL APPOINTMENTS
// --------------------------------------------------

export const getAppointments = async (req, res) => {
  try {
    const {
      doctorId,
      mobile,
      status,
      search = "",
      limit: limitRaw = 50,
      page: pageRaw = 1,
      patientClerkId,
      createdBy,
    } = req.query;

    const limit = Math.min(
      200,
      Math.max(
        1,
        parseInt(limitRaw, 10) || 50
      )
    );

    const page = Math.max(
      1,
      parseInt(pageRaw, 10) || 1
    );

    const skip = (page - 1) * limit;

    const filter = {};

    if (doctorId) {
      filter.doctorId = doctorId;
    }

    if (mobile) {
      filter.mobile = mobile;
    }

    if (status) {
      filter.status = status;
    }

    if (patientClerkId) {
      filter.createdBy = patientClerkId;
    }

    if (createdBy) {
      filter.createdBy = createdBy;
    }

    if (search) {
      const regex = new RegExp(search, "i");

      filter.$or = [
        {
          patientName: regex,
        },
        {
          mobile: regex,
        },
        {
          notes: regex,
        },
      ];
    }

    const appointments = await Appointment.find(
      filter
    )
      .sort({
        createdAt: -1,
      })
      .skip(skip)
      .limit(limit)
      .populate(
        "doctorId",
        "name specialization owner imageUrl image"
      )
      .lean();

    const total =
      await Appointment.countDocuments(filter);

    return res.json({
      success: true,
      appointments,
      meta: {
        page,
        limit,
        total,
        count: appointments.length,
      },
    });
  } catch (error) {
    console.error(
      "getAppointments error:",
      error
    );

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

// --------------------------------------------------
// GET APPOINTMENTS BY PATIENT
// --------------------------------------------------

export const getAppointmentsByPatient = async (
  req,
  res
) => {
  try {
    const queryCreatedBy =
      req.query.createdBy || null;

    const clerkUserId =
      resolveClerkUserId(req);

    const resolvedCreatedBy =
      queryCreatedBy ||
      clerkUserId ||
      null;

    console.log(
      "resolvedCreatedBy:",
      resolvedCreatedBy
    );

    if (
      !resolvedCreatedBy &&
      !req.query.mobile
    ) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const filter = {};

    if (resolvedCreatedBy) {
      filter.createdBy =
        resolvedCreatedBy;
    }

    if (req.query.mobile) {
      filter.mobile = req.query.mobile;
    }

    const appointments =
      await Appointment.find(filter)
        .sort({
          date: 1,
          time: 1,
        })
        .populate(
          "doctorId",
          "name specialization owner imageUrl image"
        )
        .lean();

    return res.json({
      success: true,
      appointments,
    });
  } catch (error) {
    console.error(
      "getAppointmentsByPatient error:",
      error
    );

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

// --------------------------------------------------
// CREATE APPOINTMENT
// --------------------------------------------------

export const createAppointment = async (
  req,
  res
) => {
  try {
    const {
      doctorId,
      patientName,
      mobile,
      age = "",
      gender = "",
      date,
      time,
      fee,
      fees,
      notes = "",
      email,
      paymentMethod,
      owner: ownerFromBody = null,
      doctorName: doctorNameFromBody,
      speciality: specialityFromBody,
      doctorImageUrl:
        doctorImageUrlFromBody,
      doctorImagePublicId:
        doctorImagePublicIdFromBody,
    } = req.body || {};

    const clerkUserId =
      resolveClerkUserId(req);

    if (!clerkUserId) {
      return res.status(401).json({
        success: false,
        message: "Authentication is required",
      });
    }

    if (
      !doctorId ||
      !patientName ||
      !mobile ||
      !date ||
      !time
    ) {
      return res.status(400).json({
        success: false,
        message:
          "doctorId, patientName, mobile, date and time are required",
      });
    }

    const numericFee = safeNumber(
      fee ?? fees ?? 0
    );

    if (
      numericFee === null ||
      numericFee < 0
    ) {
      return res.status(400).json({
        success: false,
        message:
          "fee must be a valid number",
      });
    }

    // --------------------------------------------------
    // DUPLICATE BOOKING CHECK
    // --------------------------------------------------

    const existingBooking =
      await Appointment.findOne({
        doctorId,
        createdBy: clerkUserId,
        date: String(date),
        time: String(time),
        status: {
          $nin: [
            "Canceled",
            "Cancelled",
          ],
        },
      }).lean();

    if (existingBooking) {
      return res.status(409).json({
        success: false,
        message:
          "Appointment already exists for this slot",
      });
    }

    // --------------------------------------------------
    // DOCTOR LOOKUP
    // --------------------------------------------------

    let doctor = null;

    try {
      doctor =
        await Doctor.findById(
          doctorId
        ).lean();
    } catch (error) {
      console.warn(
        "Doctor lookup failed:",
        error?.message || error
      );
    }

    if (!doctor) {
      return res.status(404).json({
        success: false,
        message: "Doctor not found",
      });
    }

    // --------------------------------------------------
    // DOCTOR DATA
    // --------------------------------------------------

    let resolvedOwner =
      ownerFromBody ||
      doctor.owner ||
      null;

    if (!resolvedOwner) {
      resolvedOwner =
        MAJOR_ADMIN_ID ||
        String(doctorId);
    }

    const doctorName =
      (doctor.name &&
        String(doctor.name).trim()) ||
      (doctorNameFromBody &&
        String(
          doctorNameFromBody
        ).trim()) ||
      "";

    const speciality =
      (doctor.specialization &&
        String(
          doctor.specialization
        ).trim()) ||
      (doctor.speciality &&
        String(
          doctor.speciality
        ).trim()) ||
      (specialityFromBody &&
        String(
          specialityFromBody
        ).trim()) ||
      "";

    const doctorImageUrl =
      (doctor.imageUrl &&
        String(
          doctor.imageUrl
        ).trim()) ||
      (doctor.image &&
        typeof doctor.image ===
          "string" &&
        String(
          doctor.image
        ).trim()) ||
      (doctor.avatarUrl &&
        String(
          doctor.avatarUrl
        ).trim()) ||
      (doctor.profileImage &&
        doctor.profileImage.url &&
        String(
          doctor.profileImage.url
        ).trim()) ||
      (doctorImageUrlFromBody &&
        String(
          doctorImageUrlFromBody
        ).trim()) ||
      "";

    const doctorImagePublicId =
      (doctor.imagePublicId &&
        String(
          doctor.imagePublicId
        ).trim()) ||
      (doctor.profileImage &&
        doctor.profileImage.publicId &&
        String(
          doctor.profileImage.publicId
        ).trim()) ||
      (doctorImagePublicIdFromBody &&
        String(
          doctorImagePublicIdFromBody
        ).trim()) ||
      "";

    const doctorImage = {
      url: doctorImageUrl,
      publicId: doctorImagePublicId,
    };

    // --------------------------------------------------
    // BASE DATA
    // --------------------------------------------------

    const base = {
      doctorId: String(
        doctor._id || doctorId
      ),

      doctorName,

      speciality,

      doctorImage,

      patientName:
        String(patientName).trim(),

      mobile:
        String(mobile).trim(),

      age:
        age !== "" &&
        age !== undefined &&
        age !== null
          ? Number(age)
          : undefined,

      gender:
        gender
          ? String(gender)
          : "",

      date:
        String(date),

      time:
        String(time),

      fees:
        numericFee,

      status:
        "Pending",

      payment: {
        method:
          String(
            paymentMethod || "Online"
          ).toLowerCase() ===
          "cash"
            ? "Cash"
            : "Online",

        status:
          "Pending",

        amount:
          numericFee,
      },

      notes:
        notes || "",

      createdBy:
        clerkUserId,

      owner:
        resolvedOwner,

      sessionId:
        null,
    };

    // --------------------------------------------------
    // FREE APPOINTMENT
    // --------------------------------------------------

    if (numericFee === 0) {
      const created =
        await Appointment.create({
          ...base,

          status:
            "Confirmed",

          payment: {
            method:
              base.payment.method,

            status:
              "Paid",

            amount:
              0,
          },

          paidAt:
            new Date(),
        });

      return res.status(201).json({
        success: true,
        appointment: created,
        checkoutUrl: null,
      });
    }

    // --------------------------------------------------
    // CASH PAYMENT
    // --------------------------------------------------

    if (
      String(paymentMethod)
        .toLowerCase() ===
      "cash"
    ) {
      const created =
        await Appointment.create({
          ...base,

          status:
            "Pending",

          payment: {
            method:
              "Cash",

            status:
              "Pending",

            amount:
              numericFee,
          },
        });

      return res.status(201).json({
        success: true,
        appointment: created,
        checkoutUrl: null,
      });
    }

    // --------------------------------------------------
    // STRIPE PAYMENT
    // --------------------------------------------------

    if (!stripe) {
      return res.status(500).json({
        success: false,
        message:
          "Stripe not configured on server",
      });
    }

    const frontendBase =
      buildFrontendBase(req);

    if (!frontendBase) {
      return res.status(500).json({
        success: false,
        message:
          "Frontend URL could not be determined. Set FRONTEND_URL.",
      });
    }

    const successUrl =
      `${frontendBase}/appointment/success` +
      `?session_id={CHECKOUT_SESSION_ID}`;

    const cancelUrl =
      `${frontendBase}/appointment/cancel`;

    let session;

    try {
      session =
        await stripe.checkout.sessions.create(
          {
            payment_method_types: [
              "card",
            ],

            mode:
              "payment",

            customer_email:
              email
                ? String(email)
                : undefined,

            line_items: [
              {
                price_data: {
                  currency:
                    "inr",

                  product_data: {
                    name:
                      `Appointment - ${String(
                        patientName
                      ).slice(
                        0,
                        40
                      )}`,
                  },

                  unit_amount:
                    Math.round(
                      numericFee * 100
                    ),
                },

                quantity:
                  1,
              },
            ],

            success_url:
              successUrl,

            cancel_url:
              cancelUrl,

            metadata: {
              doctorId:
                String(
                  doctorId
                ),

              doctorName:
                doctorName || "",

              speciality:
                speciality || "",

              patientName:
                base.patientName,

              mobile:
                base.mobile,

              clerkUserId:
                clerkUserId || "",
            },
          }
        );
    } catch (stripeError) {
      console.error(
        "Stripe create session error:",
        stripeError
      );

      const message =
        stripeError?.raw?.message ||
        stripeError?.message ||
        "Stripe error";

      return res.status(502).json({
        success: false,
        message:
          `Payment provider error: ${message}`,
      });
    }

    // --------------------------------------------------
    // SAVE APPOINTMENT
    // --------------------------------------------------

    try {
      const created =
        await Appointment.create({
          ...base,

          sessionId:
            session.id || null,

          payment: {
            ...base.payment,

            providerId:
              session.payment_intent ||
              null,
          },

          status:
            "Pending",
        });

      return res.status(201).json({
        success: true,
        appointment: created,
        checkoutUrl:
          session.url || null,
      });
    } catch (dbError) {
      console.error(
        "DB error saving appointment after Stripe session:",
        dbError
      );

      return res.status(500).json({
        success: false,
        message:
          "Failed to create appointment record",
      });
    }
  } catch (error) {
    console.error(
      "createAppointment unexpected:",
      error
    );

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

// --------------------------------------------------
// CONFIRM STRIPE PAYMENT
// --------------------------------------------------

export const confirmPayment = async (
  req,
  res
) => {
  try {
    const { session_id } =
      req.query;

    if (!session_id) {
      return res.status(400).json({
        success: false,
        message:
          "session_id is required",
      });
    }

    if (!stripe) {
      return res.status(500).json({
        success: false,
        message:
          "Stripe is not configured",
      });
    }

    let session;

    try {
      session =
        await stripe.checkout.sessions.retrieve(
          session_id
        );
    } catch (error) {
      console.error(
        "Stripe retrieve session error:",
        error
      );

      return res.status(404).json({
        success: false,
        message:
          "Stripe session not found",
      });
    }

    if (!session) {
      return res.status(404).json({
        success: false,
        message:
          "Invalid Stripe session",
      });
    }

    if (
      session.payment_status !==
      "paid"
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Payment not completed",
      });
    }

    // --------------------------------------------------
    // FIND BY SESSION ID
    // --------------------------------------------------

    let appointment =
      await Appointment.findOneAndUpdate(
        {
          sessionId:
            session_id,
        },

        {
          $set: {
            "payment.status":
              "Paid",

            "payment.providerId":
              session.payment_intent ||
              null,

            status:
              "Confirmed",

            paidAt:
              new Date(),
          },
        },

        {
          new: true,
        }
      );

    // --------------------------------------------------
    // FALLBACK USING METADATA
    // --------------------------------------------------

    if (!appointment) {
      const metadata =
        session.metadata || {};

      if (
        metadata.doctorId &&
        metadata.mobile &&
        metadata.patientName
      ) {
        appointment =
          await Appointment.findOneAndUpdate(
            {
              doctorId:
                metadata.doctorId,

              mobile:
                metadata.mobile,

              patientName:
                metadata.patientName,
            },

            {
              $set: {
                "payment.status":
                  "Paid",

                "payment.providerId":
                  session.payment_intent ||
                  null,

                status:
                  "Confirmed",

                paidAt:
                  new Date(),

                sessionId:
                  session_id,
              },
            },

            {
              new: true,
            }
          );
      }
    }

    if (!appointment) {
      return res.status(404).json({
        success: false,
        message:
          "Appointment not found for this payment session",
      });
    }

    return res.json({
      success: true,
      appointment,
    });
  } catch (error) {
    console.error(
      "confirmPayment error:",
      error
    );

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

// --------------------------------------------------
// UPDATE APPOINTMENT
// --------------------------------------------------

export const updateAppointment = async (
  req,
  res
) => {
  try {
    const { id } =
      req.params;

    const body =
      req.body || {};

    const appointment =
      await Appointment.findById(id);

    if (!appointment) {
      return res.status(404).json({
        success: false,
        message:
          "Appointment not found",
      });
    }

    const terminal =
      appointment.status ===
        "Completed" ||
      appointment.status ===
        "Canceled" ||
      appointment.status ===
        "Cancelled";

    if (
      terminal &&
      body.status &&
      body.status !==
        appointment.status
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Cannot change status of a completed/canceled appointment",
      });
    }

    const update = {};

    if (
      body.status !== undefined
    ) {
      update.status =
        body.status;
    }

    if (
      body.notes !== undefined
    ) {
      update.notes =
        body.notes;
    }

    // Reschedule
    if (
      body.date &&
      body.time
    ) {
      if (terminal) {
        return res.status(400).json({
          success: false,
          message:
            "Cannot reschedule completed/canceled appointment",
        });
      }

      update.date =
        String(body.date);

      update.time =
        String(body.time);

      update.status =
        "Rescheduled";

      update.rescheduledTo = {
        date:
          String(body.date),

        time:
          String(body.time),
      };
    }

    const updated =
      await Appointment.findByIdAndUpdate(
        id,
        {
          $set: update,
        },
        {
          new: true,
          runValidators: true,
        }
      )
        .populate({
          path: "doctorId",
          select:
            "name specialization imageUrl image",
        })
        .lean();

    return res.json({
      success: true,
      appointment:
        updated,
    });
  } catch (error) {
    console.error(
      "updateAppointment error:",
      error
    );

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

// --------------------------------------------------
// CANCEL APPOINTMENT
// --------------------------------------------------

export const cancelAppointment = async (
  req,
  res
) => {
  try {
    const { id } =
      req.params;

    const appointment =
      await Appointment.findById(id);

    if (!appointment) {
      return res.status(404).json({
        success: false,
        message:
          "Appointment not found",
      });
    }

    if (
      appointment.status ===
      "Completed"
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Completed appointment cannot be canceled",
      });
    }

    if (
      appointment.status ===
        "Canceled" ||
      appointment.status ===
        "Cancelled"
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Appointment is already canceled",
      });
    }

    appointment.status =
      "Canceled";

    if (appointment.payment) {
      if (
        appointment.payment.status ===
        "Paid"
      ) {
        appointment.payment.status =
          "Canceled";
      }
    }

    await appointment.save();

    return res.json({
      success: true,
      appointment,
    });
  } catch (error) {
    console.error(
      "cancelAppointment error:",
      error
    );

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

// --------------------------------------------------
// GET APPOINTMENT STATS
// --------------------------------------------------

export const getStats = async (
  req,
  res
) => {
  try {
    const total =
      await Appointment.countDocuments();

    const paidAgg =
      await Appointment.aggregate([
        {
          $match: {
            "payment.status":
              "Paid",
          },
        },

        {
          $group: {
            _id: null,

            totalPaid: {
              $sum:
                "$payment.amount",
            },
          },
        },
      ]);

    const revenue =
      paidAgg[0]?.totalPaid || 0;

    const sevenDaysAgo =
      new Date();

    sevenDaysAgo.setDate(
      sevenDaysAgo.getDate() - 7
    );

    const recentAppointments =
      await Appointment.countDocuments(
        {
          createdAt: {
            $gte:
              sevenDaysAgo,
          },
        }
      );

    return res.json({
      success: true,

      stats: {
        total,

        revenue,

        recentAppointments,
      },
    });
  } catch (error) {
    console.error(
      "getStats error:",
      error
    );

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

// --------------------------------------------------
// GET APPOINTMENTS BY DOCTOR
// --------------------------------------------------

export const getAppointmentsByDoctor = async (
  req,
  res
) => {
  try {
    const { doctorId } =
      req.params;

    if (!doctorId) {
      return res.status(400).json({
        success: false,
        message:
          "doctorId is required",
      });
    }

    const {
      mobile,
      status,
      search = "",
      limit: limitRaw = 50,
      page: pageRaw = 1,
    } = req.query;

    const limit = Math.min(
      200,
      Math.max(
        1,
        parseInt(
          limitRaw,
          10
        ) || 50
      )
    );

    const page = Math.max(
      1,
      parseInt(
        pageRaw,
        10
      ) || 1
    );

    const skip =
      (page - 1) * limit;

    const filter = {
      doctorId,
    };

    if (mobile) {
      filter.mobile =
        mobile;
    }

    if (status) {
      filter.status =
        status;
    }

    if (search) {
      const regex =
        new RegExp(
          search,
          "i"
        );

      filter.$or = [
        {
          patientName:
            regex,
        },

        {
          mobile:
            regex,
        },

        {
          notes:
            regex,
        },
      ];
    }

    const appointments =
      await Appointment.find(
        filter
      )
        .sort({
          date: 1,
          time: 1,
        })
        .skip(skip)
        .limit(limit)
        .populate(
          "doctorId",
          "name specialization owner imageUrl image"
        )
        .lean();

    const total =
      await Appointment.countDocuments(
        filter
      );

    return res.json({
      success: true,

      appointments,

      meta: {
        page,

        limit,

        total,

        count:
          appointments.length,
      },
    });
  } catch (error) {
    console.error(
      "getAppointmentsByDoctor error:",
      error
    );

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

// --------------------------------------------------
// GET REGISTERED USER COUNT
// --------------------------------------------------

export const getRegisteredUserCount = async (
  req,
  res
) => {
  try {
    const response =
      await clerkClient.users.getUserList(
        {
          limit: 1,
        }
      );

    return res.json({
      success: true,
      count:
        response.totalCount || 0,
    });
  } catch (error) {
    console.error(
      "getRegisteredUserCount error:",
      error
    );

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

// --------------------------------------------------
// DEFAULT EXPORT
// --------------------------------------------------

export default {
  getAppointments,
  getAppointmentsByPatient,
  createAppointment,
  confirmPayment,
  updateAppointment,
  cancelAppointment,
  getStats,
  getAppointmentsByDoctor,
  getRegisteredUserCount,
};