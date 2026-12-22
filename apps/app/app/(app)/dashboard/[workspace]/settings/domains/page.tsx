import { Button } from "@repo/design-system/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@repo/design-system/components/ui/empty";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/app/(app)/dashboard/_components/page-header";
import {
  SettingsNotice,
  SettingsStack,
  SettingsTag,
} from "@/app/(app)/dashboard/[workspace]/settings/_components/settings-ui";
import { requireDashboardScope } from "@/app/(app)/dashboard/codes/_lib/qr-codes";
import { DomainsManager } from "@/app/(app)/dashboard/domains/_components/domains-manager";
import { DomainsSample } from "@/app/(app)/dashboard/domains/_components/domains-sample";
import { GateBrandingSection } from "@/app/(app)/dashboard/domains/_components/gate-branding-section";
import { getDomainsOverview } from "@/app/(app)/dashboard/domains/_lib/domains";
import { UpgradeButton } from "@/app/(app)/dashboard/team/_components/small-actions";
import { InfoHint } from "@/components/help/info-hint";
import { UpgradeGate } from "@/components/limits/upgrade-gate";
import { getGateBranding } from "@/lib/age-gate/branding-server";
import { getCheckoutOpen } from "@/lib/checkout-availability";
import { getDomainConnectOffers } from "@/lib/domain-connect/offers";
import { parseConnectReturn } from "@/lib/domain-connect/return";
import { isFeatureAvailable } from "@/lib/feature-availability";
import { getAppTranslations } from "@/lib/i18n/app-locale";
import { isOwnWorkspaceScope } from "@/lib/own-workspace";
import { cheapestPlanWith, PLAN_LIMITS } from "@/lib/plans";
import { type PaidPlan, PLAN_NAMES } from "@/lib/pricing";
import { SHORT_LINK_BASE } from "@/lib/short-links";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAppTranslations("app.pageTitles");
  return {
    title: t("customDomains"),
    robots: { index: false, follow: false },
  };
}

const DOCS_HREF = "/docs/custom-domains";

export default async function DomainsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [t, tManager, tGate] = await Promise.all([
    getAppTranslations("app.dashboard.settings.domains.page"),
    getAppTranslations("app.dashboard.domains.domainsManager"),
    getAppTranslations("limits.upgradeGate"),
  ]);
  const scope = await requireDashboardScope();
  const { mode, plan, limit, domains, canManage } =
    await getDomainsOverview(scope);
  const isTeam = !isOwnWorkspaceScope(scope);
  const proLimit = PLAN_LIMITS.pro.customDomains;

  const header = (
    <PageHeader
      description={t("serveYourDynamicQrCodes")}
      title={
        <>
          {t("customDomains")}{" "}
          <InfoHint align="start" id="custom-domains" side="bottom" />
        </>
      }
    >
      {mode !== "disabled" && limit > 0 && (
        <SettingsTag>
          {t("lengthLimitDomains", { length: domains.length, limit })}
        </SettingsTag>
      )}
      <SettingsTag tone={plan !== "free" ? "blue" : undefined}>
        {PLAN_NAMES[plan]}
      </SettingsTag>
    </PageHeader>
  );

  if (mode === "disabled") {
    return (
      <>
        {header}
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{t("customDomainsArentAvailableRight")}</EmptyTitle>
            <EmptyDescription>{t("youCantConnectANew")}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button asChild variant="outline">
              <Link href={DOCS_HREF}>{t("howCustomDomainsWork")}</Link>
            </Button>
          </EmptyContent>
        </Empty>
      </>
    );
  }

  // Nothing connected yet: a faded sample of the page under the gate. A
  // team's plan is its owners', so only an own workspace is offered the upgrade.
  if (limit === 0 && domains.length === 0) {
    const gatePlan = (cheapestPlanWith((limits) => limits.customDomains > 0) ??
      "pro") as PaidPlan;
    return (
      <>
        {header}
        <UpgradeGate
          action={tGate("upgradeTo", { plan: PLAN_NAMES[gatePlan] })}
          body={
            <>
              {t("withProYourDynamicCodes", {
                host: new URL(SHORT_LINK_BASE).host,
                proLimit,
              })}
              {isTeam && <> {t("teamFeaturesFollowThePlan")}</>}
            </>
          }
          canUpgrade={!isTeam && getCheckoutOpen()[gatePlan]}
          figure="Domain"
          learnMoreHref={DOCS_HREF}
          plan={gatePlan}
          preview={
            <DomainsSample
              addDomain={tManager("addDomain")}
              addHint={tManager("aSubdomainSuchAsGo")}
              addTitle={tManager("addADomain")}
              checkDns={tManager("checkDns")}
              verified={tManager("verified")}
            />
          }
          surface="domains_gate"
          title={t("useYourOwnDomainFor")}
        />
      </>
    );
  }

  // One-click DNS setup (Domain Connect) for domains waiting for DNS, where
  // the viewer can verify them. Discovery streams in: the page doesn't wait.
  const oneClick =
    isFeatureAvailable("domainConnect") && canManage && limit > 0;
  const pending = oneClick ? domains.filter((domain) => !domain.verified) : [];
  const connectReturn = oneClick
    ? parseConnectReturn(await searchParams)
    : null;

  // Back from the first of two applies (Vercel's TXT on the zone apex goes in
  // its own): straight on to the provider for the second. If that offer is
  // gone, the page checks DNS as after any return.
  if (connectReturn?.applied && connectReturn.nextStep !== null) {
    const domain = pending.find(({ id }) => id === connectReturn.domainId);
    const next = domain
      ? (await getDomainConnectOffers([domain]))[domain.id]?.steps[
          connectReturn.nextStep
        ]
      : undefined;
    if (next) redirect(next);
  }

  const connectOffers =
    pending.length > 0 ? getDomainConnectOffers(pending) : undefined;

  // Owners and admins only, like the domains: the default look of the gate
  // screen on codes that use them.
  const gateBranding = canManage ? await getGateBranding(scope) : null;

  return (
    <>
      {header}
      <SettingsStack>
        {limit === 0 && (
          <SettingsNotice action={!isTeam && <UpgradeButton size="sm" />}>
            {isTeam
              ? t("thisTeamsPlanNoLonger")
              : t("yourPlanNoLongerIncludes")}{" "}
            {t("verifiedDomainsKeepWorkingFor")}
          </SettingsNotice>
        )}

        {mode === "manual" && (
          <SettingsNotice tone="info">
            {t.rich("selfHostedModePointEach", {
              link: (chunks) => <Link href={DOCS_HREF}>{chunks}</Link>,
            })}
          </SettingsNotice>
        )}

        <DomainsManager
          canAdd={limit > 0 && domains.length < limit}
          canManage={canManage}
          canUpgrade={!isTeam}
          connectOffers={connectOffers}
          connectReturn={connectReturn}
          defaultHost={new URL(SHORT_LINK_BASE).host}
          domains={domains}
          limit={limit}
        />

        {canManage && (domains.length > 0 || gateBranding) && (
          <GateBrandingSection branding={gateBranding} canEdit={limit > 0} />
        )}
      </SettingsStack>
    </>
  );
}
