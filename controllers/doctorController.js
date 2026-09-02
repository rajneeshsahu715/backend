import Doctor from "../models/doctor.js";

import {
  uploadToCloudinary,
  deleteFromCloudinary,
} from "../utils/cloudinary.js";

import jwt from "jsonwebtoken";

// ==========================================
// HELPER: Parse time to minutes
// ==========================================

const parseTimeToMinutes = (t = "") => {
  const [time = "0:00", ampm = ""] = (t || "").split(" ");

  const [hh = 0, mm = 0] = time.split(":").map(Number);

  let h = hh % 12;

  if ((ampm || "").toUpperCase() === "PM") {
    h += 12;
  }

  return h * 60 + (mm || 0);
};

// ==========================================
// HELPER: Remove duplicate slots and sort
// ==========================================

function dedupeAndSortSchedule(schedule = {}) {
  const out = {};

  Object.entries(schedule).forEach(([date, slots]) => {
    if (!Array.isArray(slots)) return;

    const uniq = Array.from(new Set(slots));

    uniq.sort(
      (a, b) =>
        parseTimeToMinutes(a) - parseTimeToMinutes(b)
    );

    out[date] = uniq;
  });

  return out;
}

// ==========================================
// HELPER: Parse schedule input
// ==========================================

function parseScheduleInput(s) {
  if (!s) return {};

  if (typeof s === "string") {
    try {
      s = JSON.parse(s);
    } catch {
      return {};
    }
  }

  return dedupeAndSortSchedule(s || {});
}

// ==========================================
// HELPER: Normalize doctor data
// ==========================================

function normalizeDocForClient(raw = {}) {
  const doc = { ...raw };

  // Convert Mongoose Map to normal object
  if (
    doc.schedule &&
    typeof doc.schedule.forEach === "function"
  ) {
    const obj = {};

    doc.schedule.forEach((val, key) => {
      obj[key] = Array.isArray(val) ? val : [];
    });

    doc.schedule = obj;
  } else if (
    !doc.schedule ||
    typeof doc.schedule !== "object"
  ) {
    doc.schedule = {};
  }

  doc.availability =
    doc.availability ?? "Available";

  doc.patients =
    doc.patients ?? "";

  doc.rating =
    doc.rating ?? 0;

  doc.fee =
    doc.fee ??
    doc.fees ??
    doc.consultationFee ??
    0;

  return doc;
};

// ==========================================
// CREATE DOCTOR
// ==========================================

export async function createDoctor(req, res) {
  try {
    const body = req.body || {};

    // Required fields
    if (!body.email || !body.password || !body.name) {
      return res.status(400).json({
        success: false,
        message: "name, email and password are required.",
      });
    }

    // Check JWT secret
    const secret = process.env.JWT_SECRET;

    if (!secret) {
      console.error("JWT_SECRET is not defined");

      return res.status(500).json({
        success: false,
        message: "Server Misconfigured",
      });
    }

    // Normalize email
    const emailLC = body.email.toLowerCase();

    // Check existing doctor
    const existingDoctor = await Doctor.findOne({
      email: emailLC,
    });

    if (existingDoctor) {
      return res.status(400).json({
        success: false,
        message: "email already in use.",
      });
    }

    // Image variables
    let imageUrl = body.imageUrl || null;
    let imagePublicId = body.imagePublicId || null;

    // Upload image if provided
    if (req.file?.path) {
      const uploaded = await uploadToCloudinary(
        req.file.path,
        "doctors"
      );

      imageUrl =
        uploaded?.secure_url ||
        uploaded?.url ||
        imageUrl;

      imagePublicId =
        uploaded?.public_id ||
        imagePublicId;
    }

    // Parse schedule
    const schedule = parseScheduleInput(body.schedule);

    // Create doctor
    const doc = new Doctor({
      email: emailLC,
      password: body.password,

      name: body.name,

      specialization:
        body.specialization || "",

      imageUrl,
      imagePublicId,

      availability:
        body.availability || "Available",

      experience:
        body.experience || "",

      qualifications:
        body.qualifications || "",

      location:
        body.location || "",

      about:
        body.about || "",

      fee:
        body.fee !== undefined
          ? Number(body.fee)
          : 0,

      schedule,

      success:
        body.success || "",

      patients:
        body.patients || "",

      rating:
        body.rating !== undefined
          ? Number(body.rating)
          : 0,
    });

    await doc.save();

    // Create JWT
    const token = jwt.sign(
      {
        id: doc._id.toString(),
        email: doc.email,
        role: "doctor",
      },
      secret,
      {
        expiresIn: "7d",
      }
    );

    // Prepare response
    const out = normalizeDocForClient(
      doc.toObject()
    );

    // Never send password
    delete out.password;

    return res.status(201).json({
      success: true,
      data: out,
      token,
    });
  } catch (err) {
    console.error("createDoctor error:", err);

    return res.status(500).json({
      success: false,
      message: "Server Error",
    });
  }
}

// ==========================================
// GET ALL DOCTORS
// ==========================================

export const getDoctors = async (req, res) => {
  try {
    const {
      q = "",
      limit: limitRaw = 200,
      page: pageRaw = 1,
    } = req.query;

    const limit = Math.min(
      500,
      Math.max(
        1,
        parseInt(limitRaw, 10) || 200
      )
    );

    const page = Math.max(
      1,
      parseInt(pageRaw, 10) || 1
    );

    const skip = (page - 1) * limit;

    // Search filter
    const match = {};

    if (
      q &&
      typeof q === "string" &&
      q.trim()
    ) {
      const re = new RegExp(
        q.trim(),
        "i"
      );

      match.$or = [
        { name: re },
        { specialization: re },
        { speciality: re },
        { email: re },
      ];
    }

    // Get doctors
    const docs = await Doctor.aggregate([
      {
        $match: match,
      },

      {
        $lookup: {
          from: "appointments",
          localField: "_id",
          foreignField: "doctorId",
          as: "appointments",
        },
      },

      {
        $addFields: {
          appointmentsTotal: {
            $size: "$appointments",
          },

          appointmentsCompleted: {
            $size: {
              $filter: {
                input: "$appointments",
                as: "a",
                cond: {
                  $in: [
                    "$$a.status",
                    [
                      "Confirmed",
                      "Completed",
                    ],
                  ],
                },
              },
            },
          },

          appointmentsCanceled: {
            $size: {
              $filter: {
                input: "$appointments",
                as: "a",
                cond: {
                  $eq: [
                    "$$a.status",
                    "Canceled",
                  ],
                },
              },
            },
          },

          earnings: {
            $sum: {
              $map: {
                input: {
                  $filter: {
                    input: "$appointments",
                    as: "a",
                    cond: {
                      $in: [
                        "$$a.status",
                        [
                          "Confirmed",
                          "Completed",
                        ],
                      ],
                    },
                  },
                },

                as: "p",

                in: {
                  $ifNull: [
                    "$$p.fees",
                    0,
                  ],
                },
              },
            },
          },
        },
      },

      {
        $project: {
          appointments: 0,
          password: 0,
        },
      },

      {
        $sort: {
          name: 1,
        },
      },

      {
        $skip: skip,
      },

      {
        $limit: limit,
      },
    ]);

    // Normalize doctors
    const normalized = docs.map((d) => ({
      _id: d._id,

      id: d._id,

      name:
        d.name || "",

      specialization:
        d.specialization ||
        d.speciality ||
        "",

      fee:
        d.fee ??
        d.fees ??
        d.consultationFee ??
        0,

      imageUrl:
        d.imageUrl ||
        d.image ||
        d.avatar ||
        null,

      appointmentsTotal:
        d.appointmentsTotal || 0,

      appointmentsCompleted:
        d.appointmentsCompleted || 0,

      appointmentsCanceled:
        d.appointmentsCanceled || 0,

      earnings:
        d.earnings || 0,

      availability:
        d.availability ??
        "Available",

      schedule:
        d.schedule &&
        typeof d.schedule === "object"
          ? d.schedule
          : {},

      patients:
        d.patients ?? "",

      rating:
        d.rating ?? 0,

      about:
        d.about ?? "",

      experience:
        d.experience ?? "",

      qualifications:
        d.qualifications ?? "",

      location:
        d.location ?? "",

      success:
        d.success ?? "",

      raw: d,
    }));

    // Total doctors
    const total =
      await Doctor.countDocuments(match);

    return res.json({
      success: true,

      data: normalized,

      doctors: normalized,

      meta: {
        page,
        limit,
        total,
      },
    });
  } catch (err) {
    console.error(
      "getDoctors:",
      err
    );

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

// ==========================================
// GET DOCTOR BY ID
// ==========================================

export async function getDoctorById(req, res) {
  try {
    const { id } = req.params;

    // Do NOT return password
    const doc = await Doctor.findById(id)
      .select("-password")
      .lean();

    if (!doc) {
      return res.status(404).json({
        success: false,
        message: "Doctor not found",
      });
    }

    return res.json({
      success: true,
      data: normalizeDocForClient(doc),
    });
  } catch (err) {
    console.error(
      "getDoctorById error:",
      err
    );

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
}

// ==========================================
// UPDATE DOCTOR
// ==========================================

export async function updateDoctor(req, res) {
  try {
    const { id } = req.params;
    const body = req.body || {};

    // Check authorization
    if (
      !req.doctor ||
      String(req.doctor._id || req.doctor.id) !==
        String(id)
    ) {
      return res.status(403).json({
        success: false,
        message:
          "Not authorized to update this doctor",
      });
    }

    const existing =
      await Doctor.findById(id);

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Doctor not found",
      });
    }

    // Upload new image
    if (req.file?.path) {
      const uploaded =
        await uploadToCloudinary(
          req.file.path,
          "doctors"
        );

      if (uploaded) {
        const previousPublicId =
          existing.imagePublicId;

        existing.imageUrl =
          uploaded.secure_url ||
          uploaded.url ||
          existing.imageUrl;

        existing.imagePublicId =
          uploaded.public_id ||
          uploaded.publicId ||
          existing.imagePublicId;

        // Delete previous image
        if (
          previousPublicId &&
          previousPublicId !==
            existing.imagePublicId
        ) {
          deleteFromCloudinary(
            previousPublicId
          ).catch((e) =>
            console.warn(
              "deleteFromCloudinary warning:",
              e?.message || e
            )
          );
        }
      }
    } else if (body.imageUrl) {
      existing.imageUrl =
        body.imageUrl;
    }

    // Update schedule
    if (body.schedule) {
      existing.schedule =
        parseScheduleInput(
          body.schedule
        );
    }

    // Updatable fields
    const updatable = [
      "name",
      "specialization",
      "experience",
      "qualifications",
      "location",
      "about",
      "fee",
      "availability",
      "success",
      "patients",
      "rating",
    ];

    updatable.forEach((key) => {
      if (body[key] !== undefined) {
        existing[key] = body[key];
      }
    });

    // Update email
    if (
      body.email &&
      body.email !== existing.email
    ) {
      const newEmail =
        body.email.toLowerCase();

      const other =
        await Doctor.findOne({
          email: newEmail,
        });

      if (
        other &&
        other._id.toString() !== id
      ) {
        return res.status(409).json({
          success: false,
          message: "Email already in use",
        });
      }

      existing.email = newEmail;
    }

    // Update password
    if (body.password) {
      existing.password =
        body.password;
    }

    await existing.save();

    const out =
      normalizeDocForClient(
        existing.toObject()
      );

    delete out.password;

    return res.json({
      success: true,
      data: out,
    });
  } catch (err) {
    console.error(
      "updateDoctor error:",
      err
    );

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
}

// ==========================================
// DELETE DOCTOR
// ==========================================

export async function deleteDoctor(
  req,
  res
) {
  try {
    const { id } = req.params;

    const existing =
      await Doctor.findById(id);

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Doctor not found.",
      });
    }

    // Delete Cloudinary image
    if (existing.imagePublicId) {
      try {
        await deleteFromCloudinary(
          existing.imagePublicId
        );
      } catch (e) {
        console.warn(
          "deleteFromCloudinary warning:",
          e?.message || e
        );
      }
    }

    await Doctor.findByIdAndDelete(id);

    return res.json({
      success: true,
      message: "Doctor removed",
    });
  } catch (err) {
    console.error(
      "deleteDoctor error:",
      err
    );

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
}

// ==========================================
// TOGGLE DOCTOR AVAILABILITY
// ==========================================

export async function toggleAvailability(
  req,
  res
) {
  try {
    const { id } = req.params;

    // Authorization
    if (
      !req.doctor ||
      String(req.doctor._id) !==
        String(id)
    ) {
      return res.status(403).json({
        success: false,
        message:
          "Not authorized to update this doctor availability",
      });
    }

    // FIX: Doctor, not doctor
    const doc =
      await Doctor.findById(id);

    if (!doc) {
      return res.status(404).json({
        success: false,
        message: "Doctor not found",
      });
    }

    // Toggle availability
    doc.availability =
      doc.availability === "Available"
        ? "Unavailable"
        : "Available";

    await doc.save();

    const out =
      normalizeDocForClient(
        doc.toObject()
      );

    delete out.password;

    return res.json({
      success: true,
      data: out,
    });
  } catch (err) {
    console.error(
      "toggleAvailability error:",
      err
    );

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
}

// ==========================================
// DOCTOR LOGIN
// ==========================================

export async function doctorLogin(
  req,
  res
) {
  try {
    const {
      email,
      password,
    } = req.body || {};

    // Required fields
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message:
          "email and password are required",
      });
    }

    // Find doctor
    const doc =
      await Doctor.findOne({
        email: email.toLowerCase(),
      }).select("+password");

    // Doctor not found
    if (!doc) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials",
      });
    }

    // Check password
    if (doc.password !== password) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials",
      });
    }

    // Check JWT secret
    const secret =
      process.env.JWT_SECRET;

    if (!secret) {
      return res.status(500).json({
        success: false,
        message: "Server Misconfigured",
      });
    }

    // Create JWT
    const token = jwt.sign(
      {
        id: doc._id.toString(),
        email: doc.email,
        role: "doctor",
      },
      secret,
      {
        expiresIn: "7d",
      }
    );

    // Prepare response
    const out =
      doc.toObject();

    // Never send password
    delete out.password;

    return res.json({
      success: true,
      token,
      data: out,
    });
  } catch (err) {
    console.error(
      "doctorLogin error:",
      err
    );

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
}