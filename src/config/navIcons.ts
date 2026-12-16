/** The menu's icons: Google Material icons, each section in its own colour
 * (chosen to stand out on the dark menu), as in the Material Icon Theme. */
import type { IconType } from "react-icons";
import {
  MdAccountBalance, MdAccountBalanceWallet, MdAdminPanelSettings, MdApartment, MdAssessment, MdAssignment, MdAssignmentInd,
  MdAssignmentTurnedIn, MdAutoAwesome, MdBadge, MdBalance, MdBarChart, MdBiotech, MdBloodtype, MdBolt, MdBuild, MdCalendarMonth,
  MdCategory, MdCelebration, MdContacts, MdContentCopy, MdContentCut, MdCreditCard, MdDinnerDining, MdDocumentScanner, MdDomain,
  MdEditNote, MdEventAvailable, MdEventNote, MdFactCheck, MdGppMaybe, MdGroups, MdHandshake, MdHandyman, MdHealthAndSafety,
  MdHowToReg, MdImageSearch, MdInbox, MdInsights, MdInventory2, MdKitchen, MdLayers, MdListAlt, MdLocalHospital, MdLocalPharmacy,
  MdLocalShipping, MdMail, MdMedicalInformation, MdMedicalServices, MdMedication, MdMeetingRoom, MdMenuBook, MdMonitorHeart,
  MdNearMe, MdNotificationsActive, MdPayments, MdPeopleAlt, MdPersonAdd, MdPersonPin, MdPersonPinCircle, MdPlaylistAddCheck,
  MdPointOfSale, MdReceipt, MdReceiptLong, MdRequestQuote, MdRestaurant, MdRoomService, MdSanitizer, MdSavings, MdScience, MdSell,
  MdSettings, MdSettingsSuggest, MdShoppingBag, MdShoppingCart, MdSmartphone, MdSoupKitchen, MdSpaceDashboard, MdSpeed,
  MdStore, MdStorefront, MdStraighten, MdSummarize, MdTaskAlt, MdTrendingUp, MdTune, MdVerifiedUser, MdVpnKey, MdWarehouse,
} from "react-icons/md";

export interface MenuIcon { Icon: IconType; color: string }

const color = {
  blue: "#64b5f6", sky: "#4fc3f7", cyan: "#4dd0e1", teal: "#4db6ac", green: "#81c784", leaf: "#aed581", lime: "#dce775",
  yellow: "#fff176", amber: "#ffd54f", orange: "#ffb74d", flame: "#ff8a65", red: "#ef9a9a", pink: "#f48fb1", purple: "#ce93d8",
  violet: "#b39ddb", indigo: "#9fa8da", brown: "#bcaaa4", grey: "#b0bec5",
};
const i = (Icon: IconType, c: keyof typeof color): MenuIcon => ({ Icon, color: color[c] });

/** A business menu's sections, by their section key (config/nav.ts). */
export const SECTION_ICONS: Record<string, MenuIcon> = {
  dashboard: i(MdSpaceDashboard, "blue"), invoices: i(MdReceiptLong, "green"), quotation: i(MdRequestQuote, "leaf"),
  order: i(MdPlaylistAddCheck, "orange"), purchase: i(MdShoppingCart, "amber"), products: i(MdInventory2, "flame"),
  stock: i(MdWarehouse, "brown"), contractor_pra: i(MdVerifiedUser, "teal"), customers: i(MdPeopleAlt, "sky"),
  suppliers: i(MdLocalShipping, "orange"), staff: i(MdBadge, "purple"), cash_register: i(MdPointOfSale, "lime"),
  banks: i(MdAccountBalance, "indigo"), expenses: i(MdPayments, "red"), other_revenue: i(MdSavings, "pink"),
  tasks: i(MdTaskAlt, "teal"), salesman: i(MdPersonPin, "violet"), reports: i(MdBarChart, "cyan"), utilities: i(MdBuild, "grey"),
  settings: i(MdSettings, "grey"), rx_inbox: i(MdNotificationsActive, "amber"), mobile_imei: i(MdSmartphone, "sky"),
  cloth_measurements: i(MdStraighten, "pink"),
  dist_companies: i(MdApartment, "indigo"), dist_catalog: i(MdInventory2, "flame"), dist_customers: i(MdStorefront, "sky"),
  dist_salesmen: i(MdPersonPinCircle, "violet"), dist_bookings: i(MdEventNote, "amber"), dist_sales: i(MdReceiptLong, "green"),
  dist_purchases: i(MdLocalShipping, "orange"), dist_reports: i(MdAssessment, "cyan"), dist_field: i(MdNearMe, "pink"),
  dist_settings: i(MdAdminPanelSettings, "grey"),
  es_products: i(MdBolt, "yellow"), es_sales: i(MdShoppingBag, "green"), es_purchases: i(MdShoppingCart, "amber"),
  es_inventory: i(MdWarehouse, "brown"), es_parties: i(MdContacts, "sky"), es_reports: i(MdAssessment, "cyan"), es_settings: i(MdStore, "grey"),
  restaurant_pos: i(MdRestaurant, "orange"), restaurant_kitchen: i(MdSoupKitchen, "red"), restaurant_menu: i(MdMenuBook, "amber"),
  restaurant_inventory: i(MdKitchen, "leaf"), restaurant_reports: i(MdInsights, "cyan"), restaurant_settings: i(MdTune, "grey"),
  clinic_dashboard: i(MdMedicalServices, "teal"), clinic_patients: i(MdPersonAdd, "sky"), clinic_doctors: i(MdMedicalInformation, "purple"),
  clinic_appointments: i(MdCalendarMonth, "amber"), clinic_consultations: i(MdHealthAndSafety, "green"), clinic_lab: i(MdScience, "cyan"),
  clinic_radiology: i(MdImageSearch, "violet"), clinic_services: i(MdListAlt, "orange"), clinic_settings: i(MdSettings, "grey"),
  lab_dashboard: i(MdSpeed, "blue"), lab_reception: i(MdHowToReg, "sky"), lab_patients: i(MdPersonAdd, "purple"),
  lab_samples: i(MdBiotech, "cyan"), lab_verify: i(MdFactCheck, "green"), lab_reports: i(MdSummarize, "amber"),
  lab_bills: i(MdReceipt, "lime"), lab_tests: i(MdScience, "teal"), lab_profile: i(MdDomain, "indigo"),
  banquet_dashboard: i(MdCelebration, "pink"), banquet_bookings: i(MdEventAvailable, "amber"), banquet_calendar: i(MdCalendarMonth, "sky"),
  banquet_menu: i(MdDinnerDining, "orange"), banquet_halls: i(MdMeetingRoom, "brown"), banquet_reports: i(MdInsights, "cyan"),
  hospital_dashboard: i(MdSpaceDashboard, "blue"), hospital_reception: i(MdRoomService, "amber"), hospital_my_cash: i(MdAccountBalanceWallet, "lime"),
  hospital_doctor_desk: i(MdMedicalServices, "teal"), hospital_profile: i(MdLocalHospital, "red"), hospital_patients: i(MdPersonAdd, "sky"),
  hospital_episodes: i(MdAssignment, "orange"), hospital_departments: i(MdApartment, "indigo"), hospital_lab: i(MdScience, "cyan"),
  hospital_blood_bank: i(MdBloodtype, "red"), hospital_radiology: i(MdImageSearch, "violet"), hospital_surgery: i(MdContentCut, "pink"),
  hospital_medicines: i(MdMedication, "green"), hospital_pharmacy_dept: i(MdLocalPharmacy, "leaf"), hospital_infection: i(MdSanitizer, "teal"),
  hospital_quality: i(MdGppMaybe, "amber"), hospital_facility: i(MdHandyman, "brown"), hospital_services: i(MdMonitorHeart, "pink"),
  hospital_finance: i(MdAccountBalance, "indigo"), hospital_purchase_cell: i(MdShoppingCart, "amber"),
  hospital_indent: i(MdAssignmentTurnedIn, "lime"), hospital_store: i(MdWarehouse, "brown"), hospital_hr: i(MdGroups, "purple"),
  hospital_logins: i(MdVpnKey, "yellow"),
  hospital_radiology_orders: i(MdAssignmentInd, "sky"), hospital_radiology_tech: i(MdDocumentScanner, "cyan"),
  hospital_radiology_reporting: i(MdEditNote, "amber"), hospital_radiology_reports: i(MdSummarize, "green"),
};

/** The Super Admin menu, by page. */
export const ADMIN_ICONS: Record<string, MenuIcon> = {
  "/admin": i(MdSpaceDashboard, "blue"), "/admin/tenants": i(MdApartment, "indigo"), "/admin/types": i(MdCategory, "purple"),
  "/admin/plans": i(MdLayers, "teal"), "/admin/users": i(MdPeopleAlt, "sky"), "/admin/products": i(MdMedication, "green"),
  "/admin/duplicates": i(MdContentCopy, "amber"), "/admin/suppliers": i(MdLocalShipping, "teal"), "/admin/price-reviews": i(MdSell, "orange"), "/admin/billori": i(MdAutoAwesome, "pink"),
  "/admin/sub-supers": i(MdHandshake, "lime"), "/admin/payments": i(MdCreditCard, "cyan"), "/admin/fbr": i(MdReceiptLong, "green"),
  "/admin/pra": i(MdAccountBalance, "indigo"), "/admin/pra/rules": i(MdBalance, "brown"), "/admin/offline-tenants": i(MdVpnKey, "yellow"),
  "/admin/eprocurement": i(MdAssignmentTurnedIn, "lime"), "/admin/queries": i(MdInbox, "flame"), "/admin/mail": i(MdMail, "red"),
  "/admin/seo": i(MdTrendingUp, "teal"),
  "/admin/billing": i(MdRequestQuote, "green"), "/admin/reports": i(MdBarChart, "blue"), "/admin/settings": i(MdSettings, "indigo"),
};

const OTHER: MenuIcon = i(MdSettingsSuggest, "grey");

export const sectionIcon = (moduleKey: string): MenuIcon => SECTION_ICONS[moduleKey] ?? OTHER;
export const adminIcon = (href: string): MenuIcon => ADMIN_ICONS[href] ?? OTHER;
