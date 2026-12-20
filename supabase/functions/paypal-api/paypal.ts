const PAYPAL_SANDBOX = Deno.env.get("PAYPAL_SANDBOX") === "true";

export const PAYPAL_API = PAYPAL_SANDBOX
  ? "https://api-m.sandbox.paypal.com"
  : "https://api-m.paypal.com";

const CLIENT_ID = Deno.env.get("PAYPAL_CLIENT_ID") ?? "";
const SECRET = Deno.env.get("PAYPAL_SECRET") ?? "";
const WEBHOOK_ID = Deno.env.get("PAYPAL_WEBHOOK_ID") ?? "";
const ALLOW_UNVERIFIED_WEBHOOKS = Deno.env.get("ALLOW_UNVERIFIED_WEBHOOKS") === "true";

let accessToken: string | null = null;
let tokenExpires = 0;

// Cache PayPal catalog to avoid creating product/plan per subscription
let cachedProductId: string | null = null;
const cachedPlans = new Map<string, string>(); // `${amount}-${currency}` -> planId

function ensureConfigured() {
  if (!CLIENT_ID || !SECRET) {
    throw new Error("PayPal not configured: missing PAYPAL_CLIENT_ID and/or PAYPAL_SECRET");
  }
}

async function getAccessToken(): Promise<string> {
  ensureConfigured();
  if (accessToken && Date.now() < tokenExpires) return accessToken;

  const auth = btoa(`${CLIENT_ID}:${SECRET}`);
  const res = await fetch(`${PAYPAL_API}/v1/oauth2/token`, {
    method: "POST",
    body: "grant_type=client_credentials",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(data?.error_description || data?.message || `PayPal auth failed (${res.status})`);
  }
  accessToken = data.access_token;
  tokenExpires = Date.now() + ((data.expires_in ?? 3600) - 60) * 1000;
  return accessToken as string;
}

async function paypalRequest(
  path: string,
  opts: { method?: string; body?: unknown; requestId?: string } = {},
): Promise<any> {
  const token = await getAccessToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
  if (opts.requestId) headers["PayPal-Request-Id"] = opts.requestId;
  const res = await fetch(`${PAYPAL_API}${path}`, {
    method: opts.method ?? "POST",
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.message || data?.name || `PayPal request failed (${res.status})`);
  }
  return data;
}

function money(amount: unknown): string {
  const n = Number(amount);
  if (!Number.isFinite(n)) throw new Error("Invalid amount");
  return n.toFixed(2);
}

export async function createOrder(params: {
  amount: unknown;
  currency: string;
  description: string;
  metadata: unknown;
  returnUrl?: string;
  cancelUrl?: string;
  baseUrl?: string;
}): Promise<any> {
  const base = params.baseUrl ?? Deno.env.get("BASE_URL") ?? "";
  return paypalRequest("/v2/checkout/orders", {
    body: {
      intent: "CAPTURE",
      purchase_units: [
        {
          amount: { currency_code: params.currency, value: money(params.amount) },
          description: params.description,
          custom_id: JSON.stringify(params.metadata),
        },
      ],
      payment_source: {
        paypal: {
          experience_context: {
            return_url: params.returnUrl || `${base}/api/paypal/return`,
            cancel_url: params.cancelUrl || `${base}/api/paypal/cancel`,
            user_action: "PAY_NOW",
          },
        },
      },
    },
  });
}

export async function captureOrder(orderId: string): Promise<any> {
  return paypalRequest(`/v2/checkout/orders/${orderId}/capture`, { body: {} });
}

export async function createSubscription(params: {
  amount: unknown;
  currency: string;
  description: string;
  metadata: unknown;
  returnUrl?: string;
  cancelUrl?: string;
  baseUrl?: string;
}): Promise<any> {
  const base = params.baseUrl ?? Deno.env.get("BASE_URL") ?? "";
  const amountStr = money(params.amount);

  // Reuse cached product
  let productId = cachedProductId;
  if (!productId) {
    try {
      const product = await paypalRequest("/v1/catalogs/products", {
        body: {
          name: "Nyander Sponsorship",
          description: "Recurring sponsorship via Nyander",
          type: "SERVICE",
          category: "CHARITY",
        },
        requestId: `product-nyander-${Date.now()}`,
      });
      productId = product.id;
      cachedProductId = productId;
    } catch (err: any) {
      const products = await paypalRequest("/v1/catalogs/products?page_size=10", { method: "GET" });
      productId = products.products?.find((p: any) => p.name === "Nyander Sponsorship")?.id || products.products?.[0]?.id;
      if (!productId) {
        throw new Error("Failed to create or find PayPal product: " + (err?.message || err));
      }
      cachedProductId = productId;
    }
  }

  // Reuse cached plan per amount/currency
  const planKey = `${amountStr}-${params.currency}`;
  let planId = cachedPlans.get(planKey) ?? null;
  if (!planId) {
    try {
      const p = await paypalRequest("/v1/billing/plans", {
        body: {
          product_id: productId,
          name: `Nyander ${amountStr} ${params.currency}/month`,
          description: params.description,
          billing_cycles: [
            {
              frequency: { interval_unit: "MONTH", interval_count: 1 },
              tenure_type: "REGULAR",
              sequence: 1,
              total_cycles: 0,
              pricing_scheme: {
                fixed_price: { value: amountStr, currency_code: params.currency },
              },
            },
          ],
          payment_preferences: {
            auto_bill_outstanding: true,
            setup_fee: { value: "0.00", currency_code: params.currency },
            setup_fee_failure_action: "CONTINUE",
            payment_failure_threshold: 3,
          },
        },
        requestId: `plan-${planKey}-${Date.now()}`,
      });
      planId = p.id;
      cachedPlans.set(planKey, planId!);
    } catch (err: any) {
      const plans = await paypalRequest(`/v1/billing/plans?product_id=${productId}&page_size=20`, { method: "GET" });
      const existing = plans.plans?.find((pl: any) => {
        const price = pl.billing_cycles?.[0]?.pricing_scheme?.fixed_price;
        return price?.value === amountStr && price?.currency_code === params.currency;
      });
      planId = existing?.id || plans.plans?.[0]?.id;
      if (!planId) {
        throw new Error("Failed to create or find PayPal plan: " + (err?.message || err));
      }
      cachedPlans.set(planKey, planId!);
    }
  }

  if (!planId) throw new Error("Failed to create or find PayPal plan");

  return paypalRequest("/v1/billing/subscriptions", {
    body: {
      plan_id: planId,
      start_time: new Date(Date.now() + 3600000).toISOString(),
      quantity: "1",
      custom_id: JSON.stringify(params.metadata),
      application_context: {
        brand_name: "Nyander",
        locale: "en-US",
        shipping_preference: "NO_SHIPPING",
        user_action: "SUBSCRIBE_NOW",
        payment_method: { payer_selected: "PAYPAL", payee_preferred: "IMMEDIATE_PAYMENT_REQUIRED" },
        return_url: params.returnUrl || `${base}/api/paypal/subscription-return`,
        cancel_url: params.cancelUrl || `${base}/api/paypal/cancel`,
      },
    },
    requestId: `sub-${Date.now()}`,
  });
}

export async function cancelSubscription(subscriptionId: string): Promise<void> {
  await paypalRequest(`/v1/billing/subscriptions/${subscriptionId}/cancel`, {
    body: { reason: "Canceled by user" },
  });
}

export async function sendPayout(params: {
  recipientEmail: string;
  amount: unknown;
  currency: string;
  note?: string;
}): Promise<any> {
  const senderBatchId = `payout-${Date.now()}`;
  return paypalRequest("/v1/payments/payouts", {
    body: {
      sender_batch_header: {
        sender_batch_id: senderBatchId,
        email_subject: "Nyander Payment Received",
        email_message: `You received a payment of ${params.currency} ${money(params.amount)} via Nyander.`,
      },
      items: [
        {
          recipient_type: "EMAIL",
          amount: { value: money(params.amount), currency: params.currency },
          receiver: params.recipientEmail,
          note: params.note || "Thank you for using Nyander!",
          sender_item_id: `item-${Date.now()}`,
        },
      ],
    },
    requestId: senderBatchId,
  });
}

export async function verifyWebhook(headers: Headers, body: unknown): Promise<boolean> {
  if (!WEBHOOK_ID) {
    if (ALLOW_UNVERIFIED_WEBHOOKS) {
      console.warn("PayPal webhook verification skipped: PAYPAL_WEBHOOK_ID not set (ALLOW_UNVERIFIED_WEBHOOKS=true)");
      return true;
    }
    console.error("PayPal webhook verification failed: PAYPAL_WEBHOOK_ID not set");
    return false;
  }

  const verification = {
    auth_algo: headers.get("paypal-auth-algo"),
    cert_url: headers.get("paypal-cert-url"),
    transmission_id: headers.get("paypal-transmission-id"),
    transmission_sig: headers.get("paypal-transmission-sig"),
    transmission_time: headers.get("paypal-transmission-time"),
    webhook_id: WEBHOOK_ID,
    webhook_event: body,
  };

  const data = await paypalRequest("/v1/notifications/verify-webhook-signature", { body: verification });
  return data.verification_status === "SUCCESS";
}
