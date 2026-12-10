/** The hospital dashboard as the Android app's own screen: today's counts, OPD flow,
 * visits by type and department, money received by method, the last seven days and
 * the open episodes. The website's own functions do every read. */
import { getHospitalStats, listEpisodes } from "../../lib/repo/hospital.ts";
import { getHospitalBreakdown } from "../../lib/repo/dashboardCharts.ts";
import { join, type S } from "./website-module";
import { dmy, rs, type Page, type Row } from "./types";

const TYPE: Record<string, string> = { opd: "OPD", ipd: "IPD", emergency: "Emergency" };
const cap = (s: string) => s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const dashboard: Page<S> = {
  menu: "/hospital",
  async view(s) {
    const [stats, br, open] = await Promise.all([getHospitalStats(), getHospitalBreakdown(s.today), listEpisodes({ date: s.today, status: "open", limit: 20 })]);
    const f = br.opdFlow;
    return {
      title: "Hospital Dashboard", refresh: 60,
      actions: [
        { label: "Register patient", icon: "add", open: { page: "/hospital/patients", params: {} } },
        { label: "Close day", icon: "check", open: { page: "/hospital/finance/closings", params: {} } },
      ],
      sections: [
        { figures: [
          { label: "Total patients", value: String(stats.totalPatients) }, { label: "OPD today", value: String(stats.openOpdToday) }, { label: "Inpatients", value: String(stats.openIpd) },
          { label: "Emergency open", value: String(stats.openEmergency) }, { label: "Revenue today", value: rs(stats.todayRevenue), strong: true },
        ] },
        { title: "Today's OPD flow", figures: [{ label: "Tokens issued", value: String(f.tokens) }, { label: "Called in", value: String(f.called) }, { label: "Seen", value: String(f.seen) }, { label: "Admitted", value: String(f.admitted) }] },
        { title: "Visits by type", empty: "No visits today.", rows: br.byType.map((r): Row => ({ title: TYPE[r.key] ?? cap(r.key), amount: String(r.n) })) },
        { title: "Visits by department", empty: "No visits today.", rows: br.byDepartment.map((r): Row => ({ title: r.key, amount: String(r.n) })) },
        { title: "Money received today", empty: "Nothing received today.", rows: br.byMethod.map((r): Row => ({ title: cap(r.key), amount: rs(r.n) })) },
        { title: "Last 7 days", rows: br.revenueTrend.map((d): Row => ({ title: dmy(d.date), amount: rs(d.value) })) },
        {
          title: "Today's open episodes", empty: "No open episodes today.",
          rows: open.map((e): Row => ({
            title: e.patient_name ?? "", detail: join(e.episode_no, TYPE[e.type] ?? e.type, e.mr_no, e.department), amount: rs(e.total_charges - e.total_paid),
            open: { page: "/hospital/episodes/view", params: { id: e.id } },
          })),
        },
      ],
    };
  },
  ops: {},
};

export const hospitalDashboardPages: Record<string, Page<S>> = { "/hospital": dashboard };
