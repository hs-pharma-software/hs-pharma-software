import { businessType } from "@/config/businessTypes";

/** Business types that keep their records in the same tables and screens. */
export type Family = "retail" | "distributor" | "electric" | "restaurant" | "hospital" | "clinic" | "lab" | "radiology" | "banquet";

const BY_TYPE: Record<string, Family> = {
  distributor: "distributor", electronics_solar: "electric", restaurant: "restaurant", hospital: "hospital",
  clinic: "clinic", lab: "lab", radiology_center: "radiology", banquet_hall: "banquet",
};

/** Pharmacies, general, cloth and mobile stores and contractors are "retail". */
export const familyOf = (typeId: string | null | undefined): Family => BY_TYPE[businessType(typeId).id] ?? "retail";

const HOME: Record<Family, string> = {
  retail: "/dashboard", distributor: "/dashboard", electric: "/dashboard", restaurant: "/dashboard", hospital: "/hospital",
  clinic: "/clinic", lab: "/lab", radiology: "/hospital/radiology", banquet: "/banquet",
};

export const homePathFor = (typeId: string | null | undefined): string => HOME[familyOf(typeId)];
