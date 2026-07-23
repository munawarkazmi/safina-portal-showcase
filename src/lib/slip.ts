import { openReport, esc, rs } from "./print";

export function openSlipPDF(slip: any, staffName: string, staffRole: string, period: string) {
  const d = slip.detail ?? {};
  const visiting = d.staff_type === "visiting";
  let html = `<table><tbody>`;
  html += `<tr><td>Employee</td><td class="r"><b>${esc(staffName)}</b></td></tr>`;
  html += `<tr><td>Designation</td><td class="r">${esc(staffRole)}</td></tr>`;
  html += `<tr><td>Employment type</td><td class="r">${esc(String(d.staff_type ?? "full_time").replace("_", " "))}</td></tr>`;
  html += `</tbody></table>`;
  if (visiting) {
    html += `<table><tbody>
      <tr><td>Minutes taught</td><td class="r">${esc(d.minutes_taught ?? 0)}</td></tr>
      <tr><td>Hourly rate</td><td class="r">${rs(d.hourly_rate ?? 0)}</td></tr>
      <tr class="total"><td>Net pay</td><td class="r">${rs(slip.net_pay)}</td></tr>
    </tbody></table>`;
  } else {
    html += `<table><tbody>
      <tr><td>Base salary</td><td class="r">${rs(slip.base_salary)}</td></tr>
      <tr><td>Absences</td><td class="r">${esc(slip.absences)}</td></tr>
      <tr><td>Late arrivals</td><td class="r">${esc(slip.lates)} (${esc(d.converted_lates ?? 0)} counted as leave)</td></tr>
      <tr><td>Total leaves (2 allowed)</td><td class="r">${esc(d.total_leaves ?? 0)}</td></tr>
      <tr><td>Chargeable days</td><td class="r">${esc(slip.chargeable_days)}</td></tr>
      <tr><td>Per-day rate (salary ÷ ${esc(d.divisor ?? 30)})</td><td class="r">${rs(d.per_day ?? 0)}</td></tr>
      <tr><td>Deduction</td><td class="r">− ${rs(slip.deduction)}</td></tr>
      <tr class="total"><td>Net pay</td><td class="r">${rs(slip.net_pay)}</td></tr>
    </tbody></table>`;
  }
  openReport("Salary Slip", `${staffName} · ${period}`, html, true, ["Employee's signature", "Principal's signature"]);
}
