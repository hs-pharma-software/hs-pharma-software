import { useAuthStore } from "../store/authStore";

/** Who may read purchase records (the server refuses others: sqlPolicy). */
export function maySeePurchases(): boolean {
  const user = useAuthStore.getState().currentUser;
  return !(user?.role === "staff" && Array.isArray(user.permissions)) || user.permissions.some((p) => p === "purchase" || p === "suppliers" || p === "reports");
}
