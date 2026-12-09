/** A clinic's or lab's own details, printed on its slips and reports, as an
 * Android screen. The website's own functions (lib/clinicProfile.ts) save them. */
import { loadClinicProfile, saveClinicProfile } from "../../lib/clinicProfile.ts";
import type { S } from "./website-module";
import { str, type Page } from "./types";

export const profilePage = (menu: string, title: string, noun: string): Page<S> => ({
  menu,
  async view() {
    const p = await loadClinicProfile();
    return {
      title,
      actions: [{
        label: "Edit details", icon: "edit", op: "save",
        fields: [
          { key: "name", label: `${noun} name`, type: "text", value: p.name, required: true }, { key: "address", label: "Address", type: "multiline", value: p.address },
          { key: "contact", label: "Contact", type: "phone", value: p.contact }, { key: "phc", label: "PHC registration no", type: "text", value: p.phc_reg_no }, { key: "ntn", label: "NTN no", type: "text", value: p.ntn },
        ],
      }],
      sections: [{
        note: `These details print at the top of the ${noun.toLowerCase()}'s slips and reports.`,
        figures: [{ label: "Name", value: p.name }, { label: "Address", value: p.address }, { label: "Contact", value: p.contact }, { label: "PHC registration", value: p.phc_reg_no }, { label: "NTN", value: p.ntn }].filter((f) => f.value),
      }],
    };
  },
  ops: {
    save: { async run(_s, _a, v) { await saveClinicProfile({ name: str(v.name), address: str(v.address), contact: str(v.contact), phc_reg_no: str(v.phc), ntn: str(v.ntn) }); return { message: "Saved." }; } },
  },
});
