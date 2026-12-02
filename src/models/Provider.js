const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { hashPasswordPreSave } = require('../utils/hashPassword');

const providerSchema = new mongoose.Schema(
  {
    // Basic Information
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      match: [
        /^\w+([\.-]?\w+)*@\w+([\.-]?\w+)*(\.\w{2,3})+$/,
        'Please provide a valid email',
      ],
    },
    password: {
      type: String,
      required: function () {
        return !this.googleId && !this.facebookId;
      },
      minlength: 6,
      select: false,
    },
    fullName: {
      type: String,
      required: true,
      trim: true,
    },
    phoneNumber: {
      type: String,
      // Same as User.phoneNumber: social sign-ups have no phone number yet,
      // and requiring one made Model.create() throw for them.
      required: [
        function () {
          return !this.googleId && !this.facebookId;
        },
        'Please provide a phone number',
      ],
      validate: {
        validator: (value) => value == null || value === '' || /^[0-9]{10,15}$/.test(value),
        message: 'Please provide a valid phone number',
      },
    },
    profilePhoto: {
      type: String,
    },
    profilePhotoId: {
      type: String,
    },

    // Provider Type Information
    providerType: {
      type: String,
      enum: ['doctor', 'home_service', 'vendor', 'pending'],
      required: true,
      default: 'pending',
    },
    providerSubType: {
      type: String,
      enum: ['electrician', 'plumber', 'ac_repairer', 'cleaner', null],
    },

    // Professional Information
    specialty: String, // For doctors
    profession: String, // For home service
    category: String, // For vendors
    experience: {
      type: String,
    },
    briefDescription: {
      type: String,
      maxlength: 500,
    },
    rate: String,
    consultationFee: {
      type: Number,
      default: 0,
    },

    // Business Information
    professionalName: String, // For doctors - clinic name
    businessName: String, // For vendors

    // Location
    city: {
      type: String,
    },
    serviceAreas: [String], // Areas where provider offers services
    address: {
      street: String,
      city: String,
      postalCode: String,
      country: {
        type: String,
        default: 'Pakistan',
      },
    },

    // Identification
    idNumber: {
      type: String,
    },

    // Documents
    documents: {
      medicalLicense: {
        name: String,
        url: String,
        publicId: String,
        uploadedAt: Date,
        verified: {
          type: Boolean,
          default: false,
        },
      },
      degreeCertificate: {
        name: String,
        url: String,
        publicId: String,
        uploadedAt: Date,
        verified: {
          type: Boolean,
          default: false,
        },
      },
      professionalCertificate: {
        name: String,
        url: String,
        publicId: String,
        uploadedAt: Date,
        verified: {
          type: Boolean,
          default: false,
        },
      },
      businessLicense: {
        name: String,
        url: String,
        publicId: String,
        uploadedAt: Date,
        verified: {
          type: Boolean,
          default: false,
        },
      },
      nationalIdCard: {
        name: String,
        url: String,
        publicId: String,
        uploadedAt: Date,
        verified: {
          type: Boolean,
          default: false,
        },
      },
    },

    // Social Login
    googleId: String,
    facebookId: String,

    // Status & Onboarding (Updated Flow - Mirrors User Flow)
    status: {
      type: String,
      enum: [
        'pending_email_verification',  // Just signed up
        'email_verified',              // Email verified, profile not submitted
        'pending_review',              // Profile submitted, waiting for admin
        'approved',                    // Admin approved
        'rejected'                     // Admin rejected
      ],
      default: 'pending_email_verification',
    },
    onboardingStatus: {
      type: String,
      enum: ['pending_email', 'pending_documents', 'pending_approval', 'approved', 'rejected'],
      default: 'pending_email',
      // pending_email: Email not verified yet (stored in PendingSignup)
      // pending_documents: Email verified, account created, needs to upload documents
      // pending_approval: Documents submitted, awaiting admin review (isVerified=false)
      // approved: Admin approved, can login (isVerified=true)
      // rejected: Admin rejected, can resubmit documents
    },
    profileComplete: {
      type: Boolean,
      default: false,
    },
    onboardingStep: {
      type: Number,
      default: 0,
      min: 0,
      max: 3,
    },
    isVerified: {
      type: Boolean,
      default: false,
      // CRITICAL: Provider can only login when isVerified=true (set by admin approval)
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    // ✅ UPDATED: Use 'pending', 'active', 'inactive' flags
    emailVerified: {
      type: String,
      enum: ['pending', 'active', 'inactive'],
      default: 'pending',
      // pending: Email not verified yet
      // active: Email verified
      // inactive: Email verification failed/revoked
    },
    adminVerified: {
      type: String,
      enum: ['pending', 'active', 'inactive'],
      default: 'pending',
      // pending: Awaiting admin approval
      // active: Admin approved (can login)
      // inactive: Admin rejected (cannot login)
    },
    emailVerificationToken: String,
    emailVerificationExpire: Date,
    emailVerificationSentAt: Date,
    emailVerificationAttempts: {
      type: Number,
      default: 0,
    },
    rejectionReason: String,
    adminNotes: String,
    verifiedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
    },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
    },
    rejectedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
    },
    approvedAt: Date,
    rejectedAt: Date,
    submittedAt: Date, // When profile was submitted for review
    
    // Admin verification outcome — the canonical state the admin console
    // reads (services/admin/providerStatus.js is its only writer, and keeps
    // the older adminVerified flag that login checks in step).
    verificationStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'pending',
    },
    // Suspension is separate from verification: an approved provider an admin
    // has suspended is not "rejected" (the dashboard used to count them so).
    isSuspended: {
      type: Boolean,
      default: false,
    },
    suspendedReason: String,
    suspendedAt: Date,
    suspendedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
    },
    canLogin: {
      type: Boolean,
      default: false,
    },
    
    // Online Status
    isOnline: {
      type: Boolean,
      default: false,
    },
    // Home-services discovery (HS2). Migration-safe defaults: providers
    // seeded before these fields existed stay searchable city-wide.
    isAvailable: {
      type: Boolean,
      default: true,
    },
    serviceRadius: {
      type: Number, // km
      default: 15,
    },
    // Test and QA accounts stay usable but never appear in customer search —
    // see modules/homeservice/services/providerVisibility.js.
    hideFromSearch: {
      type: Boolean,
      default: false,
    },
    basePrice: {
      type: Number, // PKR starting price shown on provider cards
      default: 0,
    },
    // A home-service provider's SERVICE BASE — the area they work from, used
    // for "near you" ranking. It is an area, not a position: stored rounded to
    // ~500 m (services/geo.js coarsen) and overwritten in place, never
    // appended. The live trip position is NOT stored anywhere (NFR-08; see
    // sockets/lastLocationStore.js). The default below is a placeholder, which
    // `locationSource: 'default'` says honestly.
    currentLocation: {
      type: {
        type: String,
        enum: ['Point'],
        default: 'Point',
      },
      coordinates: {
        type: [Number], // [lng, lat]
        default: [74.3587, 31.5204], // Lahore centre placeholder — see locationSource
      },
    },
    // Where currentLocation came from:
    //   default   — the placeholder; distance to this provider is unknown
    //   city      — their city's centroid; distance is approximate
    //   profile   — pinned by the provider on the availability screen
    //   go_online — sampled once when going online (only if they opted in)
    //   seed      — demo data
    locationSource: {
      type: String,
      enum: ['default', 'city', 'profile', 'go_online', 'seed'],
      default: 'default',
    },
    locationUpdatedAt: Date,
    // Opt-in: refresh the base from the phone each time they go online.
    autoUpdateBaseOnOnline: {
      type: Boolean,
      default: false,
    },
    lastSeen: {
      type: Date,
    },

    // Availability
    availability: {
      monday: { start: String, end: String, isAvailable: Boolean },
      tuesday: { start: String, end: String, isAvailable: Boolean },
      wednesday: { start: String, end: String, isAvailable: Boolean },
      thursday: { start: String, end: String, isAvailable: Boolean },
      friday: { start: String, end: String, isAvailable: Boolean },
      saturday: { start: String, end: String, isAvailable: Boolean },
      sunday: { start: String, end: String, isAvailable: Boolean },
    },

    // Ratings
    ratings: {
      average: {
        type: Number,
        default: 0,
        min: 0,
        max: 5,
      },
      count: {
        type: Number,
        default: 0,
      },
      breakdown: {
        1: { type: Number, default: 0 },
        2: { type: Number, default: 0 },
        3: { type: Number, default: 0 },
        4: { type: Number, default: 0 },
        5: { type: Number, default: 0 },
      },
    },

    // Reviews
    reviews: [
      {
        user: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'User',
        },
        rating: {
          type: Number,
          required: true,
          min: 1,
          max: 5,
        },
        comment: String,
        createdAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],

    // Stats
    totalBookings: {
      type: Number,
      default: 0,
    },
    completedBookings: {
      type: Number,
      default: 0,
    },
    cancelledBookings: {
      type: Number,
      default: 0,
    },

    // Authentication
    lastLoginDate: Date,
    refreshToken: String,
    // One entry per signed-in client, by hash only (src/services/refreshSessions.js).
    // `refreshToken` above is the old single slot, read once to migrate.
    refreshSessions: {
      type: [
        {
          _id: false,
          hash: String,
          prevHash: String,
          rotatedAt: Date,
          createdAt: Date,
          lastUsedAt: Date,
        },
      ],
      select: false,
      default: undefined,
    },
    resetPasswordToken: String,
    resetPasswordExpire: Date,

    // Stripe Connect (for wallet payouts to bank)
    stripeConnectAccountId: { type: String, sparse: true, index: true },
    stripeConnectStatus: {
      type: String,
      enum: ['not_started', 'pending', 'active', 'restricted'],
      default: 'not_started',
    },
    stripeChargesEnabled: { type: Boolean, default: false },
    stripePayoutsEnabled: { type: Boolean, default: false },
    stripeDetailsSubmitted: { type: Boolean, default: false },
  },
  {
    timestamps: true,
  }
);

// Indexes
// (email is already indexed by `unique: true` on the field; a second
// index({ email: 1 }) declared the same index twice and made createIndexes —
// and scripts/sync-indexes.js — fail with an index-name conflict.)
providerSchema.index({ providerType: 1 });
providerSchema.index({ city: 1 });
providerSchema.index({ 'ratings.average': -1 });
providerSchema.index({ verificationStatus: 1 });
// Admin console: state filters (the pending queue sorts by submittedAt),
// sign-ups by month, search by phone.
providerSchema.index({ verificationStatus: 1, isSuspended: 1, submittedAt: 1 });
providerSchema.index({ createdAt: -1 });
providerSchema.index({ phoneNumber: 1 });
providerSchema.index({ status: 1 });
providerSchema.index({ emailVerified: 1 });
providerSchema.index({ adminVerified: 1 });
providerSchema.index({ onboardingStatus: 1 });
providerSchema.index({ currentLocation: '2dsphere' });
providerSchema.index({ providerType: 1, providerSubType: 1, isAvailable: 1 });

// Track if document is new for post-save hook
providerSchema.pre('save', function (next) {
  this.wasNew = this.isNew;
  next();
});

// Hash password before saving (shared hook — see utils/hashPassword.js for
// the double-hash bug it fixes)
providerSchema.pre('save', hashPasswordPreSave);

// Create wallet for new providers
providerSchema.post('save', async function (doc, next) {
  if (doc.wasNew) {
    const Wallet = require('./Wallet');
    await Wallet.findOneAndUpdate(
      { owner: doc._id, ownerType: 'Provider' },
      { $setOnInsert: { owner: doc._id, ownerType: 'Provider', balance: 0 } },
      { upsert: true, new: true }
    );
  }
  next();
});

// Match passwords
providerSchema.methods.matchPassword = async function (enteredPassword) {
  // See User.matchPassword — no password loaded/set means "doesn't match",
  // not a 500 from bcrypt.compare(x, undefined).
  if (!this.password) return false;
  return await bcrypt.compare(enteredPassword, this.password);
};

// Check if all required documents are uploaded
providerSchema.methods.checkDocumentsComplete = function () {
  const requiredDocs = {
    doctor: ['medicalLicense', 'degreeCertificate', 'nationalIdCard'],
    home_service: ['professionalCertificate', 'nationalIdCard'],
    vendor: ['businessLicense', 'nationalIdCard'],
  };

  if (this.providerType === 'pending') {
    return false;
  }

  const required = requiredDocs[this.providerType];
  return required.every((doc) => this.documents[doc] && this.documents[doc].url);
};

// Update rating
providerSchema.methods.updateRating = function (newRating) {
  const currentTotal = this.ratings.average * this.ratings.count;
  this.ratings.count += 1;
  this.ratings.average = (currentTotal + newRating) / this.ratings.count;
  this.ratings.breakdown[newRating] += 1;
};

// Generate reset password token
providerSchema.methods.getResetPasswordToken = function () {
  const resetToken = crypto.randomBytes(20).toString('hex');

  this.resetPasswordToken = crypto
    .createHash('sha256')
    .update(resetToken)
    .digest('hex');

  this.resetPasswordExpire = Date.now() + 10 * 60 * 1000; // 10 minutes

  return resetToken;
};

// Sanitize provider data for response
providerSchema.methods.toJSON = function () {
  const obj = this.toObject();
  delete obj.password;
  delete obj.refreshToken;
  delete obj.refreshSessions;
  delete obj.resetPasswordToken;
  delete obj.resetPasswordExpire;
  delete obj.__v;
  return obj;
};

// Admin deletion is a soft delete (deletedAt): deleted accounts disappear from
// every query automatically — see models/plugins/softDelete.js.
providerSchema.plugin(require('./plugins/softDelete'));

module.exports = mongoose.model('Provider', providerSchema);