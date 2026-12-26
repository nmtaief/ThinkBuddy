"use client";

import React from "react";
import { Crown, Check } from "lucide-react";
import { Language } from "@/lib/i18n";

const TIERS = [
  {
    name: "Basic",
    price: "৳49",
    color: "#58cc02",
    bn: ["সব strength/weakness ফিচার", "অল্প AI ক্রেডিট", "রুটিন, রিভিশন ও প্র্যাকটিস"],
    en: ["All strength/weakness features", "A little AI credit", "Routine, revision and practice"],
  },
  {
    name: "Pro",
    price: "৳149",
    color: "#1cb0f6",
    bn: ["Basic-এর সবকিছু", "AI দিয়ে আপলোড করা হোমওয়ার্ক রিচেক", "বেশি AI ক্রেডিট"],
    en: ["Everything in Basic", "AI rechecks uploaded homework", "More AI credit"],
  },
  {
    name: "Plus",
    price: "৳499",
    color: "#ce82ff",
    bn: ["Pro-এর সবকিছু", "আরও প্রাণবন্ত কথা বলা AI", "সবচেয়ে বেশি AI ক্রেডিট"],
    en: ["Everything in Pro", "A livelier talking AI", "The most AI credit"],
  },
];

export const SubscriptionView: React.FC<{ lang: Language }> = ({ lang }) => {
  const bn = lang === "bn";
  return (
    <section data-testid="subscription-page" style={{ maxWidth: 980, margin: "0 auto", padding: "8px 4px 40px" }}>
      <div style={{ textAlign: "center", marginBottom: 28 }}>
        <Crown size={40} style={{ color: "#ffc800" }} aria-hidden="true" />
        <h2 style={{ fontSize: 30, margin: "8px 0 6px", fontWeight: 800 }}>
          {bn ? "সাবস্ক্রিপশন প্যাকেজ" : "Subscription packages"}
        </h2>
        <p style={{ color: "var(--tb-muted)", margin: 0, fontSize: 15.5 }}>
          {bn ? "তোমার পড়ার ধরন অনুযায়ী প্যাকেজ বেছে নাও।" : "Pick the package that fits how you study."}
        </p>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: 18 }}>
        {TIERS.map((tier) => (
          <article
            key={tier.name}
            data-testid={`subscription-${tier.name.toLowerCase()}`}
            style={{
              background: "var(--color-surface)",
              color: "var(--tb-ink)",
              border: `2px solid ${tier.color}`,
              borderRadius: 20,
              padding: 24,
              boxShadow: `0 5px 0 ${tier.color}`,
            }}
          >
            <h3 style={{ margin: "0 0 4px", fontSize: 20, fontWeight: 800, color: tier.color }}>{tier.name}</h3>
            <div style={{ fontSize: 34, fontWeight: 800, marginBottom: 14 }}>
              {tier.price}
              <span style={{ color: "var(--tb-muted)", fontWeight: 400, fontSize: 14 }}>{bn ? "/মাস" : "/month"}</span>
            </div>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
              {(bn ? tier.bn : tier.en).map((item) => (
                <li key={item} style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 14.5 }}>
                  <Check size={17} style={{ color: tier.color, flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
      <p style={{ textAlign: "center", color: "var(--tb-muted)", fontSize: 14.5, marginTop: 26 }}>
        {bn
          ? "পেইড সাবস্ক্রিপশন এখনো চালু হয়নি—শীঘ্রই আসছে। ডেমো ও ফ্রি অ্যাকাউন্ট এখনই খোলা আছে।"
          : "Paid subscription is not available yet—coming soon. The demo and free account are open now."}
      </p>
    </section>
  );
};
