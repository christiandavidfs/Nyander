import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import * as paypal from "./paypal.ts";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false } },
);

const FEE_RAW = parseFloat(Deno.env.get("PLATFORM_FEE_PERCENT") || "10");
const PLATFORM_FEE_PERCENT = Number.isFinite(FEE_RAW) ? FEE_RAW : 10;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, paypal-auth-algo, paypal-cert-url, paypal-transmission-id, paypal-transmission-sig, paypal-transmission-time",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const ALLOWED_ORIGINS = (Deno.env.get("CORS_ORIGINS") ||
  "https://nyander-pets.netlify.app,http://localhost:8081,http://localhost:19006")
  .split(",").map((o) => o.trim()).filter(Boolean);

function originAllowed(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // mobile apps / server-to-server
  return ALLOWED_ORIGINS.includes(origin);
}

async function authenticate(req: Request): Promise<{ id: string; email?: string } | null> {
  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) return null;
  const supaUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";
  try {
    const res = await fetch(`${supaUrl}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: anon },
    });
    if (!res.ok) return null;
    const user = await res.json().catch(() => null);
    return user?.id ? { id: String(user.id), email: user.email } : null;
  } catch (_) {
    return null;
  }
}

async function catBelongsTo(catId: string, shelterId: string): Promise<boolean> {
  try {
    const { data } = await supabase.from("cats").select("shelter_id").eq("id", catId).maybeSingle();
    return !!data && data.shelter_id === shelterId;
  } catch (_) {
    return false;
  }
}

async function sponsorOwnedBy(sponsorId: string, userId: string): Promise<boolean> {
  try {
    const { data } = await supabase.from("sponsors").select("owner_id").eq("id", sponsorId).maybeSingle();
    return !!data && data.owner_id === userId;
  } catch (_) {
    return false;
  }
}

function validAmount(amount: number, max = 1000): boolean {
  return Number.isFinite(amount) && amount > 0 && amount <= max;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function html(body: string): Response {
  return new Response(body, { status: 200, headers: { ...CORS, "Content-Type": "text/html; charset=utf-8" } });
}

function errMsg(err: any): string {
  return err?.message || String(err);
}

async function isDemoUser(userId: unknown): Promise<boolean> {
  if (!userId) return false;
  try {
    const { data } = await supabase.from("profiles").select("email").eq("id", String(userId)).maybeSingle();
    const email = data?.email || "";
    return email.endsWith(".demo@nyander.app") || email.includes("demo@nyander.app");
  } catch (_) {
    return false;
  }
}

async function isDemoSponsor(sponsorId: unknown): Promise<boolean> {
  if (!sponsorId) return false;
  try {
    const { data: s } = await supabase.from("sponsors").select("owner_id").eq("id", String(sponsorId)).maybeSingle();
    if (!s?.owner_id) return false;
    return await isDemoUser(s.owner_id);
  } catch (_) {
    return false;
  }
}

async function getShelterPaypalEmail(shelterId: unknown): Promise<string | null> {
  if (!shelterId) return null;
  try {
    const { data } = await supabase.from("profiles").select("paypal_email").eq("id", String(shelterId)).maybeSingle();
    return data?.paypal_email || null;
  } catch (err: any) {
    console.error("Error fetching shelter PayPal email:", err.message);
    return null;
  }
}

function successPage(message: string, isSuccess: boolean): string {
  const icon = isSuccess ? "&#9989;" : "&#9888;";
  const color = isSuccess ? "#34c759" : "#ff9500";
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Nyander - Payment</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0;background:#f5f5f7;color:#1d1d1f}.card{text-align:center;padding:48px 32px;background:white;border-radius:20px;box-shadow:0 4px 24px rgba(0,0,0,0.08);max-width:400px}.icon{font-size:64px;margin-bottom:16px}h1{font-size:24px;margin:0 0 8px}p{font-size:16px;color:#86868b;margin:0 0 24px;line-height:1.5}.btn{display:inline-block;padding:12px 32px;background:${color};color:white;text-decoration:none;border-radius:12px;font-weight:600;font-size:16px}.btn:hover{opacity:0.9}</style>
</head>
<body><div class="card"><div class="icon">${icon}</div><h1>${isSuccess ? "Payment Successful!" : "Payment Issue"}</h1><p>${message}</p><a class="btn" href="javascript:window.close()">Close this tab</a></div></body></html>`;
}

function infoPage(message: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Nyander</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0;background:#f5f5f7;color:#1d1d1f}.card{text-align:center;padding:48px 32px;background:white;border-radius:20px;box-shadow:0 4px 24px rgba(0,0,0,0.08);max-width:400px}.icon{font-size:64px;margin-bottom:16px}h1{font-size:24px;margin:0 0 8px}p{font-size:16px;color:#86868b;margin:0 0 24px}.btn{display:inline-block;padding:12px 32px;background:#007aff;color:white;text-decoration:none;border-radius:12px;font-weight:600}.btn:hover{opacity:0.9}</style>
</head>
<body><div class="card"><div class="icon">&#8505;</div><h1>Payment Canceled</h1><p>${message}</p><a class="btn" href="javascript:window.close()">Close this tab</a></div></body></html>`;
}

// ─── Webhook handlers ────────────────────────────────────────────────────────

async function handlePaymentCapture(event: any) {
  const resource = event.resource;
  const customId = resource?.custom_id;
  if (!customId) return;
  let metadata: any;
  try {
    metadata = JSON.parse(customId);
  } catch (_) {
    return;
  }

  const orderId = resource.supplementary_data?.related_ids?.order_id || resource.id;
  const captureId = resource.id;

  if (metadata.type === "donation") {
    const { data: existing } = await supabase
      .from("donations")
      .select("status")
      .in("paypal_order_id", [orderId, captureId])
      .maybeSingle();
    if (existing?.status === "completed") return;

    const { error: updErr } = await supabase
      .from("donations")
      .update({ status: "completed", completed_at: new Date().toISOString() })
      .in("paypal_order_id", [orderId, captureId]);
    if (updErr) console.error("Donation update failed:", updErr.message);

    if (metadata.shelterId) {
      const amount = parseFloat(resource.amount?.value || "0");
      if (Number.isFinite(amount) && amount > 0) {
        if (!existing || existing.status !== "completed") {
          await supabase.rpc("increment_shelter_earnings", { shelter_id: metadata.shelterId, amount });
        }
      }
      const shelterEmail = await getShelterPaypalEmail(metadata.shelterId);
      if (shelterEmail) {
        const feeRaw = amount * (PLATFORM_FEE_PERCENT / 100);
        const fee = Number.isFinite(feeRaw) ? feeRaw : 0;
        const shelterAmount = Number.isFinite(amount - fee) ? amount - fee : amount;
        if (shelterAmount > 0) {
          try {
            const payout = await paypal.sendPayout({
              recipientEmail: shelterEmail,
              amount: shelterAmount,
              currency: resource.amount?.currency_code || "EUR",
              note: `Donation via Nyander (${PLATFORM_FEE_PERCENT}% platform fee deducted)`,
            });
            await supabase
              .from("donations")
              .update({
                payout_status: "completed",
                payout_id: payout.batch_header?.payout_batch_id,
                platform_fee: fee,
              })
              .in("paypal_order_id", [orderId, captureId]);
          } catch (err: any) {
            console.error("Payout failed:", err.message);
          }
        }
      }
    }
  } else if (metadata.type === "sponsor_listing") {
    const expiresAt = new Date();
    expiresAt.setFullYear(expiresAt.getFullYear() + 1);
    await supabase
      .from("sponsors")
      .update({ status: "active", started_at: new Date().toISOString(), expires_at: expiresAt.toISOString() })
      .eq("id", metadata.sponsorId);
  }
}

async function handleSubscriptionActivated(event: any) {
  const id = event.resource?.id;
  if (!id) return;
  const { data: sponsorship } = await supabase
    .from("sponsorships")
    .select("id,user_id,cat_id")
    .eq("paypal_subscription_id", id)
    .maybeSingle();
  if (sponsorship) {
    await supabase.from("sponsorships").update({ status: "active" }).eq("paypal_subscription_id", id);
    // Amount changes create a new subscription: replace older ones for same user+cat.
    try {
      const { data: others } = await supabase
        .from("sponsorships")
        .select("id,paypal_subscription_id")
        .eq("user_id", sponsorship.user_id)
        .eq("cat_id", sponsorship.cat_id)
        .eq("status", "active")
        .neq("paypal_subscription_id", id);
      for (const old of others || []) {
        try { await paypal.cancelSubscription(old.paypal_subscription_id); } catch (_) {}
        await supabase
          .from("sponsorships")
          .update({ status: "canceled", canceled_at: new Date().toISOString() })
          .eq("id", old.id);
      }
    } catch (err) {
      console.warn("Old subscription replacement error:", err);
    }
  } else {
    await supabase.from("sponsors").update({ status: "active", started_at: new Date().toISOString() }).eq("paypal_subscription_id", id);
  }
}

async function handleSubscriptionCancelled(event: any) {
  const id = event.resource?.id;
  if (!id) return;
  const { data: sponsorship } = await supabase
    .from("sponsorships")
    .select("id")
    .eq("paypal_subscription_id", id)
    .maybeSingle();
  if (sponsorship) {
    await supabase.from("sponsorships").update({ status: "canceled", canceled_at: new Date().toISOString() }).eq("paypal_subscription_id", id);
  } else {
    await supabase.from("sponsors").update({ status: "expired" }).eq("paypal_subscription_id", id);
  }
}

async function handleSaleCompleted(event: any) {
  const billingAgreementId = event.resource?.billing_agreement_id;
  if (!billingAgreementId) return;
  const { data: sponsorship } = await supabase
    .from("sponsorships")
    .select("shelter_id, payment_count")
    .eq("paypal_subscription_id", billingAgreementId)
    .maybeSingle();
  if (sponsorship?.shelter_id) {
    const amt = parseFloat(event.resource?.amount?.total || "0");
    if (Number.isFinite(amt) && amt > 0) {
      await supabase.rpc("increment_shelter_earnings", { shelter_id: sponsorship.shelter_id, amount: amt });
    }
    await supabase
      .from("sponsorships")
      .update({
        last_payment_at: new Date().toISOString(),
        payment_count: (sponsorship.payment_count || 0) + 1,
      })
      .eq("paypal_subscription_id", billingAgreementId);
    await supabase.from("notifications").insert({
      user_id: sponsorship.shelter_id,
      type: "sponsorship_payment",
      message: "New monthly sponsorship payment received!",
    });
  }
}

async function handlePayoutItem(event: any) {
  const batchId = event.resource?.payout_batch_id || event.resource?.sender_batch_id;
  const status = String(event.event_type).includes("SUCCEEDED") ? "completed" : "failed";
  if (!batchId) return;
  await supabase.from("donations").update({ payout_status: status }).eq("payout_id", batchId);
  await supabase.from("sponsorships").update({ payout_status: status }).eq("payout_id", batchId);
}

// ─── Router ──────────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: CORS });
  }

  if (!originAllowed(req)) {
    return new Response(JSON.stringify({ error: "Origin not allowed" }), {
      status: 403,
      headers: { ...CORS, "Content-Type": "application/json" },
    });
  }

  const url = new URL(req.url);
  const marker = "/paypal-api";
  const markerIdx = url.pathname.indexOf(marker);
  const route = (markerIdx >= 0 ? url.pathname.slice(markerIdx + marker.length) : url.pathname).replace(/\/$/, "") || "/";
  const baseUrl = Deno.env.get("BASE_URL") ||
    url.origin + (markerIdx >= 0 ? url.pathname.slice(0, markerIdx + marker.length) : `${url.origin}/functions/v1/paypal-api`.slice(url.origin.length));

  try {
    // Health
    if (req.method === "GET" && route === "/health") {
      return json({
        status: "ok",
        service: "nyander-paypal-api",
        runtime: "supabase-edge",
        version: "1.0.0",
        timestamp: new Date().toISOString(),
      });
    }

    // PayPal donation return
    if (req.method === "GET" && route === "/api/paypal/return") {
      try {
        const token = url.searchParams.get("token");
        if (!token) return html(successPage("Missing payment token", false));
        const captured = await paypal.captureOrder(token);
        if (captured.status !== "COMPLETED") {
          return html(successPage("Payment not completed", false));
        }
        const purchaseUnit = captured.purchase_units?.[0];
        let metadata: any = {};
        try {
          metadata = JSON.parse(purchaseUnit?.custom_id || "{}");
        } catch (_) {}
        const amount = parseFloat(purchaseUnit?.payments?.captures?.[0]?.amount?.value || "0");

        await supabase
          .from("donations")
          .update({ status: "completed", completed_at: new Date().toISOString() })
          .eq("paypal_order_id", captured.id);

        if (metadata.shelterId && amount > 0) {
          await supabase.rpc("increment_shelter_earnings", { shelter_id: metadata.shelterId, amount });
        }

        const shelterEmail = await getShelterPaypalEmail(metadata.shelterId);
        if (shelterEmail) {
          const fee = amount * (PLATFORM_FEE_PERCENT / 100);
          const shelterAmount = amount - fee;
          try {
            const payout = await paypal.sendPayout({
              recipientEmail: shelterEmail,
              amount: shelterAmount,
              currency: purchaseUnit?.payments?.captures?.[0]?.amount?.currency_code || "EUR",
              note: `Donation received via Nyander (${PLATFORM_FEE_PERCENT}% platform fee)`,
            });
            await supabase
              .from("donations")
              .update({
                payout_status: "completed",
                payout_id: payout.batch_header?.payout_batch_id,
                platform_fee: fee,
              })
              .eq("paypal_order_id", captured.id);
          } catch (payoutErr: any) {
            console.error("Payout failed, will retry:", errMsg(payoutErr));
            await supabase.from("donations").update({ payout_status: "failed" }).eq("paypal_order_id", captured.id);
          }
        }
        return html(successPage("Donation successful! Thank you for your support.", true));
      } catch (error) {
        console.error("Return handler error:", error);
        return html(successPage("Payment processing error", false));
      }
    }

    // Subscription return
    if (req.method === "GET" && route === "/api/paypal/subscription-return") {
      try {
        const subscriptionId = url.searchParams.get("subscription_id");
        if (!subscriptionId) return html(successPage("Missing subscription ID", false));
        await supabase.from("sponsorships").update({ status: "active" }).eq("paypal_subscription_id", subscriptionId);
        return html(successPage("Sponsorship activated! You will be charged monthly. Thank you!", true));
      } catch (error) {
        console.error("Subscription return error:", error);
        return html(successPage("Subscription activation error", false));
      }
    }

    // Cancel page
    if (req.method === "GET" && route === "/api/paypal/cancel") {
      return html(infoPage("Payment canceled. No charges were made."));
    }

    // Sponsor yearly return
    if (req.method === "GET" && route === "/api/paypal/sponsor-return") {
      try {
        const token = url.searchParams.get("token");
        if (!token) return html(infoPage("Sponsor payment could not be verified."));
        const capture = await paypal.captureOrder(token);
        const { data: sponsor } = await supabase
          .from("sponsors")
          .select("id")
          .eq("paypal_order_id", capture.id)
          .maybeSingle();
        if (sponsor) {
          const expiresAt = new Date();
          expiresAt.setFullYear(expiresAt.getFullYear() + 1);
          await supabase
            .from("sponsors")
            .update({ status: "active", started_at: new Date().toISOString(), expires_at: expiresAt.toISOString() })
            .eq("id", sponsor.id);
        }
        return html(successPage("Sponsor payment successful! Your listing is now active.", true));
      } catch (error) {
        console.error("Sponsor return error:", error);
        return html(infoPage("Sponsor payment completed, but there was a verification issue. Contact support."));
      }
    }

    // Sponsor subscription return
    if (req.method === "GET" && route === "/api/paypal/sponsor-subscription-return") {
      try {
        const subscriptionId = url.searchParams.get("subscription_id");
        if (!subscriptionId) return html(infoPage("Sponsor subscription could not be verified."));
        const { data: sponsor } = await supabase
          .from("sponsors")
          .select("id")
          .eq("paypal_subscription_id", subscriptionId)
          .maybeSingle();
        if (sponsor) {
          await supabase
            .from("sponsors")
            .update({ status: "active", started_at: new Date().toISOString() })
            .eq("id", sponsor.id);
        }
        return html(successPage("Sponsor subscription active! Your listing is now live.", true));
      } catch (error) {
        console.error("Sponsor subscription return error:", error);
        return html(infoPage("Sponsor subscription completed, but there was a verification issue. Contact support."));
      }
    }

    // Webhook (raw body needed for signature verification)
    if (req.method === "POST" && route === "/webhooks/paypal") {
      try {
        const rawBody = await req.text();
        const event = JSON.parse(rawBody);

        if (event.id) {
          const { data: seen } = await supabase
            .from("processed_webhook_events")
            .select("id")
            .eq("id", event.id)
            .maybeSingle();
          if (seen?.id) return json({ received: true, deduplicated: true });
        }

        const isValid = await paypal.verifyWebhook(req.headers, event);
        if (!isValid) {
          console.error("Webhook verification failed");
          return new Response("Webhook verification failed", { status: 400, headers: CORS });
        }

        if (event.id) {
          const { error } = await supabase
            .from("processed_webhook_events")
            .insert({ id: event.id, event_type: event.event_type || "unknown" });
          if (error && !error.message?.includes("duplicate key") && !error.message?.includes("unique")) {
            console.warn("Webhook idempotency insert error:", error.message);
          }
        }

        switch (event.event_type) {
          case "PAYMENT.CAPTURE.COMPLETED":
            await handlePaymentCapture(event);
            break;
          case "BILLING.SUBSCRIPTION.ACTIVATED":
            await handleSubscriptionActivated(event);
            break;
          case "BILLING.SUBSCRIPTION.CANCELLED":
            await handleSubscriptionCancelled(event);
            break;
          case "PAYMENT.SALE.COMPLETED":
            await handleSaleCompleted(event);
            break;
          case "PAYMENT.PAYOUTS-ITEM.SUCCEEDED":
          case "PAYMENT.PAYOUTS-ITEM.FAILED":
          case "PAYMENT.PAYOUTS-ITEM.BLOCKED":
            await handlePayoutItem(event);
            break;
          default:
            console.log(`Unhandled event type: ${event.event_type}`);
        }
        return json({ received: true });
      } catch (error) {
        console.error("Webhook error:", error);
        return json({ error: errMsg(error) }, 500);
      }
    }

    // ── POST JSON routes (authenticated) ──
    if (req.method === "POST") {
      const user = await authenticate(req);
      if (!user) {
        return json({ error: "Unauthorized" }, 401);
      }
      const userId = user.id;
      const body: any = await req.json().catch(() => ({}));

      if (route === "/api/paypal/create-order") {
        try {
          const { catId, shelterId, currency = "EUR" } = body;
          const amount = Number(body.amount);
          if (!catId || !shelterId || !body.amount || !validAmount(amount)) {
            return json({ error: "Invalid or missing fields: catId, shelterId, amount" }, 400);
          }
          if (!(await catBelongsTo(String(catId), String(shelterId)))) {
            return json({ error: "Cat does not belong to that shelter" }, 403);
          }

          if (await isDemoUser(userId)) {
            const mockId = `MOCK-ORDER-${Date.now()}`;
            await supabase.from("donations").insert({
              cat_id: catId,
              shelter_id: shelterId,
              donor_id: userId,
              amount,
              currency,
              paypal_order_id: mockId,
              status: "completed",
              completed_at: new Date().toISOString(),
              platform_fee: 0,
              payout_status: "pending",
            });
            await supabase.rpc("increment_shelter_earnings", { shelter_id: shelterId, amount });
            return json({ mock: true, success: true, orderID: mockId });
          }

          const order = await paypal.createOrder({
            amount,
            currency,
            description: `Donation for ${catId}`,
            metadata: { catId, shelterId, type: "donation" },
            baseUrl,
          });

          await supabase.from("donations").insert({
            cat_id: catId,
            shelter_id: shelterId,
            donor_id: userId,
            amount,
            currency,
            paypal_order_id: order.id,
            status: "pending",
            platform_fee: 0,
            payout_status: "pending",
          });

          const approvalUrl = order.links?.find((l: any) => l.rel === "payer-action")?.href ||
            order.links?.find((l: any) => l.rel === "approve")?.href;
          return json({ orderID: order.id, approval_url: approvalUrl });
        } catch (error: any) {
          console.error("Error creating order:", errMsg(error));
          return json({ error: errMsg(error) }, 500);
        }
      }

      if (route === "/api/paypal/capture-order") {
        try {
          if (!body.orderId) return json({ error: "Missing orderId" }, 400);
          const capture = await paypal.captureOrder(String(body.orderId));
          return json(capture);
        } catch (error: any) {
          console.error("Error capturing order:", errMsg(error));
          return json({ error: errMsg(error) }, 500);
        }
      }

      if (route === "/api/paypal/create-subscription") {
        try {
          const { catId, shelterId, currency = "EUR" } = body;
          const amount = Number(body.amount);
          if (!catId || !shelterId || !body.amount || !validAmount(amount)) {
            return json({ error: "Invalid or missing fields: catId, shelterId, amount" }, 400);
          }
          if (!(await catBelongsTo(String(catId), String(shelterId)))) {
            return json({ error: "Cat does not belong to that shelter" }, 403);
          }

          if (await isDemoUser(userId)) {
            const mockId = `MOCK-SUB-${Date.now()}`;
            // Demo amount change replaces the previous sponsorship immediately.
            await supabase
              .from("sponsorships")
              .update({ status: "canceled", canceled_at: new Date().toISOString() })
              .eq("user_id", userId)
              .eq("cat_id", catId)
              .in("status", ["active", "pending"]);
            await supabase.from("sponsorships").insert({
              cat_id: catId,
              user_id: userId,
              shelter_id: shelterId,
              paypal_subscription_id: mockId,
              amount,
              interval: "month",
              currency,
              status: "active",
            });
            await supabase.rpc("increment_shelter_earnings", { shelter_id: shelterId, amount });
            return json({ mock: true, success: true, subscriptionID: mockId });
          }

          const subscription = await paypal.createSubscription({
            amount,
            currency,
            description: `Sponsorship for ${catId}`,
            metadata: { catId, shelterId, type: "sponsorship" },
            baseUrl,
          });

          await supabase.from("sponsorships").insert({
            cat_id: catId,
            user_id: userId,
            shelter_id: shelterId,
            paypal_subscription_id: subscription.id,
            amount,
            interval: "month",
            currency,
            status: "pending",
          });

          const approvalUrl = subscription.links?.find((l: any) => l.rel === "approve")?.href;
          if (!approvalUrl) throw new Error("No approval URL in PayPal response");
          return json({ subscriptionID: subscription.id, approval_url: approvalUrl });
        } catch (error: any) {
          console.error("Error creating subscription:", errMsg(error));
          return json({ error: errMsg(error) }, 500);
        }
      }

      if (route === "/api/paypal/cancel-subscription") {
        try {
          const subscriptionId = body.subscriptionId ? String(body.subscriptionId) : "";
          if (!subscriptionId) return json({ error: "Missing subscriptionId" }, 400);

          const { data: sponsorship } = await supabase
            .from("sponsorships")
            .select("id,user_id")
            .eq("paypal_subscription_id", subscriptionId)
            .maybeSingle();

          if (sponsorship) {
            if (sponsorship.user_id !== userId) {
              return json({ error: "Forbidden" }, 403);
            }
            if (!subscriptionId.startsWith("MOCK-")) {
              await paypal.cancelSubscription(subscriptionId);
            }
            await supabase
              .from("sponsorships")
              .update({ status: "canceled", canceled_at: new Date().toISOString() })
              .eq("paypal_subscription_id", subscriptionId);
            return json({ success: true });
          }

          const { data: sponsor } = await supabase
            .from("sponsors")
            .select("id,owner_id")
            .eq("paypal_subscription_id", subscriptionId)
            .maybeSingle();
          if (!sponsor) return json({ error: "Subscription not found" }, 404);
          if (sponsor.owner_id !== userId) return json({ error: "Forbidden" }, 403);
          if (!subscriptionId.startsWith("MOCK-")) {
            await paypal.cancelSubscription(subscriptionId);
          }
          await supabase
            .from("sponsors")
            .update({ status: "expired" })
            .eq("paypal_subscription_id", subscriptionId);
          return json({ success: true });
        } catch (error: any) {
          console.error("Error canceling subscription:", errMsg(error));
          return json({ error: errMsg(error) }, 500);
        }
      }

      if (route === "/api/paypal/create-sponsor-order") {
        try {
          const { sponsorId, currency = "USD" } = body;
          const amount = Number(body.amount);
          if (!sponsorId || !body.amount || amount !== 150) {
            return json({ error: "Invalid or missing fields: sponsorId, amount (150)" }, 400);
          }
          if (!(await sponsorOwnedBy(String(sponsorId), userId))) {
            return json({ error: "Sponsor listing not owned by user" }, 403);
          }

          if (await isDemoSponsor(sponsorId)) {
            const expiresAt = new Date();
            expiresAt.setFullYear(expiresAt.getFullYear() + 1);
            await supabase
              .from("sponsors")
              .update({
                status: "active",
                started_at: new Date().toISOString(),
                expires_at: expiresAt.toISOString(),
                paypal_order_id: `MOCK-SPONSOR-ORDER-${Date.now()}`,
              })
              .eq("id", sponsorId);
            return json({ mock: true, success: true });
          }

          const order = await paypal.createOrder({
            amount,
            currency,
            description: "Sponsor listing yearly subscription",
            metadata: { sponsorId, type: "sponsor_listing" },
            returnUrl: `${baseUrl}/api/paypal/sponsor-return`,
            cancelUrl: `${baseUrl}/api/paypal/cancel`,
            baseUrl,
          });

          await supabase.from("sponsors").update({ paypal_order_id: order.id }).eq("id", sponsorId);

          const approvalUrl = order.links?.find((l: any) => l.rel === "payer-action")?.href ||
            order.links?.find((l: any) => l.rel === "approve")?.href;
          return json({ orderID: order.id, approval_url: approvalUrl });
        } catch (error: any) {
          console.error("Error creating sponsor order:", errMsg(error));
          return json({ error: errMsg(error) }, 500);
        }
      }

      if (route === "/api/paypal/create-sponsor-subscription") {
        try {
          const { sponsorId, currency = "USD" } = body;
          const amount = Number(body.amount);
          if (!sponsorId || !body.amount || amount !== 15) {
            return json({ error: "Invalid or missing fields: sponsorId, amount (15)" }, 400);
          }
          if (!(await sponsorOwnedBy(String(sponsorId), userId))) {
            return json({ error: "Sponsor listing not owned by user" }, 403);
          }

          if (await isDemoSponsor(sponsorId)) {
            await supabase
              .from("sponsors")
              .update({
                status: "active",
                started_at: new Date().toISOString(),
                paypal_subscription_id: `MOCK-SPONSOR-SUB-${Date.now()}`,
              })
              .eq("id", sponsorId);
            return json({ mock: true, success: true });
          }

          const subscription = await paypal.createSubscription({
            amount,
            currency,
            description: "Sponsor listing monthly",
            metadata: { sponsorId, type: "sponsor_listing" },
            returnUrl: `${baseUrl}/api/paypal/sponsor-subscription-return`,
            cancelUrl: `${baseUrl}/api/paypal/cancel`,
            baseUrl,
          });

          await supabase.from("sponsors").update({ paypal_subscription_id: subscription.id }).eq("id", sponsorId);

          const approvalUrl = subscription.links?.find((l: any) => l.rel === "approve")?.href;
          if (!approvalUrl) throw new Error("No approval URL in PayPal response");
          return json({ subscriptionID: subscription.id, approval_url: approvalUrl });
        } catch (error: any) {
          console.error("Error creating sponsor subscription:", errMsg(error));
          return json({ error: errMsg(error) }, 500);
        }
      }

      if (route === "/api/track-affiliate-click") {
        try {
          const { catId, affiliateId, referralCode, timestamp, userAgent } = body;
          const ts = timestamp ? new Date(timestamp) : new Date();
          await supabase.from("affiliate_clicks").insert({
            cat_id: catId,
            affiliate_id: affiliateId,
            referral_code: referralCode,
            timestamp: Number.isNaN(ts.getTime()) ? new Date().toISOString() : ts.toISOString(),
            user_agent: userAgent,
          });
          return json({ success: true });
        } catch (error: any) {
          console.error("Error tracking affiliate click:", errMsg(error));
          return json({ error: errMsg(error) }, 500);
        }
      }
    }

    return json({ error: "Not found", route }, 404);
  } catch (error) {
    console.error("Edge function error:", error);
    return json({ error: errMsg(error) }, 500);
  }
});
