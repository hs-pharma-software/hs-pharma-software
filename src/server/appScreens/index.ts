/** The Android app's described pages, by business type. */
import { createScreens } from "./engine";
import { distModule } from "./dist";
import { restModule } from "./rest";
import { labModule } from "./lab";
import { clinicModule } from "./clinic";
import { hospitalModule, radiologyCentreModule } from "./hospital";

export const screens = createScreens([distModule, restModule, labModule, clinicModule, hospitalModule, radiologyCentreModule]);
