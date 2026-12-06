"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.paystackSecretKey = void 0;
const params_1 = require("firebase-functions/params");
/** Paystack secret key (sk_live_… or sk_test_…). Set with: firebase functions:secrets:set PAYSTACK_SECRET_KEY */
exports.paystackSecretKey = (0, params_1.defineSecret)('PAYSTACK_SECRET_KEY');
//# sourceMappingURL=secrets.js.map