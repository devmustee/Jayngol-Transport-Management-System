"use server";

import { setContributionRate, waiveContribution } from "@/services/contributions";
import { reverseWaiver, waiveBalances, waiveFleetDay } from "@/services/waivers";
import { formatNaira } from "@/lib/money";
import { returnPath } from "@/lib/return-path";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { systemClock } from "@/lib/clock";
import { formatShortDate } from "@/lib/format";
import { DomainError } from "@/lib/errors";
import type { FormState } from "@/lib/form-state";
import { clearSession, clientIp, requireCtx, setSessionCookie } from "@/lib/session";
import { changeIssueDate, changeTricycleBalance, issueTricycle, returnTricycle } from "@/services/assignments";
import { login } from "@/services/auth";
import { finishBackEntries, openBackEntries } from "@/services/back-entries";
import type { Ctx } from "@/services/context";
import { clearSackingAlert, confirmSacking, reinstateOperator } from "@/services/dismissals";
import {
  confirmBankDeposit,
  confirmBankItems,
  confirmBankPayment,
  correctOpeningBalance,
  correctReconciliation,
  recordReconciliation,
  setOpeningBalance,
  undoBankConfirm,
} from "@/services/bank";
import { recordDeposit, reverseDeposit } from "@/services/deposits";
import { refundAllDue, settleDeposit, undoSettlement } from "@/services/deposit-settlements";
import { addNonCollectionDay, closeCash, correctCashCount, removeNonCollectionDay } from "@/services/finance";
import { markMyNoticesRead } from "@/services/notices";
import { saveTourProgress, saveUpdatesSeen } from "@/services/guide-progress";
import { helpForRefusal } from "@/guide";
import { markAllRead, openNotification } from "@/services/notifications";
import { isStaff } from "@/lib/permissions";
import { isAppLink } from "@/lib/notification-catalogue";
import { acceptTransfer, createTransfer, rejectTransfer, voidTransfer } from "@/services/transfers";
import {
  addExpenseLine,
  cancelAdvance,
  countersignAdvance,
  correctExpense,
  createAdvance,
  finishAdvance,
  recordExpense,
  rejectExpense,
  removeExpense,
  sendBackAdvance,
  submitAdvance,
  voidExpenseLine,
} from "@/services/expenses";
import { approveAward, rejectAward } from "@/services/awards";
import { cancelLoan, grantLoan } from "@/services/loans";
import { approveLoanRequest, rejectLoanRequest, requestLoan, withdrawLoanRequest } from "@/services/loan-requests";
import { recordPayment, reversePayment } from "@/services/payments";
import { changeRuleAmount } from "@/services/rules";
import {
  adjustStock,
  correctReceipt,
  createStockItem,
  takeOutItems,
  receiveStock,
  returnPart,
  updateStockItem,
} from "@/services/store";
import {
  cancelWorkOrder,
  checkInService,
  completeWorkOrder,
  reportFault,
  rescheduleService,
} from "@/services/workshop";
import {
  cancelMeeting,
  closeMeeting,
  markRemainingAbsent,
  recordAttendance,
  scheduleMeeting,
} from "@/services/meetings";
import { confirmViolation, raiseLateWork, rejectViolation, waiveFines, waiveViolation } from "@/services/violations";
import { createOperator, markOperatorLeft, updateOperator } from "@/services/operators";
import { createTricycle, retireTricycle, unretireTricycle, updateTricycle } from "@/services/tricycles";
import {
  changeOwnPassword,
  createStaff,
  resetStaffPassword,
  setOperatorPin,
  setStaffStatus,
} from "@/services/users";

const values = (data: FormData) => Object.fromEntries(data);

const toState = (error: unknown, ctx?: Ctx): FormState => {
  if (error instanceof DomainError) {
    const topic = ctx ? helpForRefusal(ctx.actor.role, [error.message, ...Object.values(error.fieldErrors ?? {})]) : null;
    return { error: error.message, fieldErrors: error.fieldErrors, ...(topic ? { help: { id: topic.id, title: topic.title } } : {}) };
  }
  throw error;
};

/** Runs a change for the logged-in user and refreshes the screens. */
async function perform<T>(work: (ctx: Ctx) => Promise<T>, message: string | ((result: T) => string)): Promise<FormState> {
  const ctx = await requireCtx();
  let result: T;
  try {
    result = await work(ctx);
  } catch (error) {
    return toState(error, ctx);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: typeof message === "string" ? message : message(result) };
}

/** Says which past balances a back-dated issue added. */
const raisedText = (raised: { days: string[]; totalKobo: number } | undefined) => {
  if (!raised || raised.days.length === 0) return "";
  const span =
    raised.days.length === 1
      ? formatShortDate(raised.days[0]!)
      : `${formatShortDate(raised.days[0]!)} to ${formatShortDate(raised.days.at(-1)!)}`;
  return ` Added ${raised.days.length} daily balance${raised.days.length === 1 ? "" : "s"} (${span}), ${formatNaira(raised.totalKobo)}.`;
};

export async function loginAction(_: FormState, data: FormData): Promise<FormState> {
  let role: string;
  try {
    const result = await login(
      {
        phone: String(data.get("phone") ?? ""),
        secret: String(data.get("secret") ?? ""),
        ip: await clientIp(),
      },
      systemClock,
    );
    await setSessionCookie(result.token);
    role = result.role;
  } catch (error) {
    return toState(error);
  }
  redirect(returnPath(data.get("next"), role));
}

export async function logoutAction() {
  await clearSession();
  redirect("/login");
}

export async function createTricycleAction(_: FormState, data: FormData): Promise<FormState> {
  const ctx = await requireCtx();
  let id: string;
  try {
    id = (await createTricycle(ctx, values(data)))!.id;
  } catch (error) {
    return toState(error, ctx);
  }
  revalidatePath("/", "layout");
  redirect(`/tricycles/${id}`);
}

export async function updateTricycleAction(id: string, _: FormState, data: FormData): Promise<FormState> {
  const ctx = await requireCtx();
  try {
    await updateTricycle(ctx, id, values(data));
  } catch (error) {
    return toState(error, ctx);
  }
  revalidatePath("/", "layout");
  redirect(`/tricycles/${id}`);
}

export async function retireTricycleAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => retireTricycle(ctx, id, values(data)), "Tricycle retired.");
}

export async function unretireTricycleAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => unretireTricycle(ctx, id, values(data)), "Tricycle is back in stock.");
}

export async function createOperatorAction(_: FormState, data: FormData): Promise<FormState> {
  const ctx = await requireCtx();
  let id: string;
  try {
    id = (await createOperator(ctx, values(data)))!.id;
  } catch (error) {
    return toState(error, ctx);
  }
  revalidatePath("/", "layout");
  redirect(`/operators/${id}`);
}

export async function updateOperatorAction(id: string, _: FormState, data: FormData): Promise<FormState> {
  const ctx = await requireCtx();
  try {
    await updateOperator(ctx, id, values(data));
  } catch (error) {
    return toState(error, ctx);
  }
  revalidatePath("/", "layout");
  redirect(`/operators/${id}`);
}

export async function markOperatorLeftAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => markOperatorLeft(ctx, id, values(data)), "Operator marked as left.");
}

export async function setOperatorPinAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => setOperatorPin(ctx, id, values(data)), "Portal PIN saved.");
}

export async function issueTricycleAction(_: FormState, data: FormData) {
  return perform((ctx) => issueTricycle(ctx, values(data)), (result) => `Tricycle issued.${raisedText(result?.raised)}`);
}

export async function returnTricycleAction(assignmentId: string, _: FormState, data: FormData) {
  return perform((ctx) => returnTricycle(ctx, assignmentId, values(data)), "Tricycle returned.");
}

export async function openBackEntriesAction(_: FormState, data: FormData) {
  return perform((ctx) => openBackEntries(ctx, values(data)), "Back entries are open. Fines for those days wait.");
}

export async function finishBackEntriesAction(_state: FormState, _data: FormData) {
  return perform((ctx) => finishBackEntries(ctx), "Back entries finished. Tonight's run checks those days.");
}

export async function changeIssueDateAction(assignmentId: string, _: FormState, data: FormData) {
  return perform((ctx) => changeIssueDate(ctx, assignmentId, values(data)), (raised) => `Date issued changed.${raisedText(raised)}`);
}

export async function changeTricycleBalanceAction(tricycleId: string, _: FormState, data: FormData) {
  return perform((ctx) => changeTricycleBalance(ctx, tricycleId, values(data)), "Daily balance saved.");
}

export async function createStaffAction(_: FormState, data: FormData) {
  return perform((ctx) => createStaff(ctx, values(data)), "Staff login created.");
}

export async function setStaffStatusAction(
  id: string,
  status: "active" | "disabled",
  _: FormState,
) {
  return perform((ctx) => setStaffStatus(ctx, id, status), "Login updated.");
}

export async function resetStaffPasswordAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => resetStaffPassword(ctx, id, values(data)), "Password reset.");
}

export async function changePasswordAction(_: FormState, data: FormData) {
  return perform((ctx) => changeOwnPassword(ctx, values(data)), "Password changed.");
}

export async function recordPaymentAction(_: FormState, data: FormData): Promise<FormState> {
  const ctx = await requireCtx();
  let id: string;
  try {
    id = (await recordPayment(ctx, values(data))).id;
  } catch (error) {
    return toState(error, ctx);
  }
  revalidatePath("/", "layout");
  redirect(`/payments/${id}`);
}

export async function reversePaymentAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => reversePayment(ctx, id, values(data)), "Payment reversed.");
}

export async function recordDepositAction(_: FormState, data: FormData): Promise<FormState> {
  const ctx = await requireCtx();
  let id: string;
  try {
    id = (await recordDeposit(ctx, values(data))).id;
  } catch (error) {
    return toState(error, ctx);
  }
  revalidatePath("/", "layout");
  redirect(`/deposits/${id}`);
}

export async function reverseDepositAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => reverseDeposit(ctx, id, values(data)), "Saving reversed.");
}

export async function settleDepositAction(_: FormState, data: FormData) {
  return perform(
    (ctx) => settleDeposit(ctx, { ...values(data), clear: data.getAll("clear") }),
    (result) =>
      result.givenBackKobo > 0
        ? `Savings settled. Give ${formatNaira(result.givenBackKobo)} back to the operator.`
        : "Savings settled.",
  );
}

export async function refundAllAction(_: FormState, data: FormData) {
  return perform(
    (ctx) => refundAllDue(ctx, { ...values(data), operatorIds: data.getAll("operatorIds") }),
    (result) => `${result.count} refunded. Give back ${formatNaira(result.givenBackKobo)} in all.`,
  );
}

export async function undoSettlementAction(id: string, _: FormState) {
  return perform((ctx) => undoSettlement(ctx, id), "Refund undone. The savings are held again.");
}

export async function closeCashAction(_: FormState, data: FormData) {
  return perform(
    (ctx) => closeCash(ctx, values(data)),
    (r) => {
      const difference = r.countedKobo - r.expectedKobo;
      const result = difference === 0 ? "It matches" : `${difference < 0 ? "Short" : "Over"} by ${formatNaira(Math.abs(difference))}`;
      const taken = r.takenOverKobo > 0 ? ` ${formatNaira(r.takenOverKobo)} is now in your cash.` : "";
      return `Cash closed: ${formatNaira(r.countedKobo)} counted. ${result}.${taken}`;
    },
  );
}

export async function correctCashCountAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => correctCashCount(ctx, id, values(data)), "Count corrected.");
}

export async function confirmViolationAction(id: string, _: FormState) {
  return perform((ctx) => confirmViolation(ctx, id), "Offence confirmed and fine added.");
}

export async function rejectViolationAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => rejectViolation(ctx, id, values(data)), "Offence rejected.");
}

export async function waiveViolationAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => waiveViolation(ctx, id, values(data)), "Fine waived.");
}

/** The ticked fines on the Fines owed list, waived together. */
export async function waiveFinesAction(_: FormState, data: FormData): Promise<FormState> {
  let message = "";
  const state = await perform(async (ctx) => {
    const done = await waiveFines(ctx, { chargeIds: data.getAll("chargeId").map(String), reason: data.get("waiveReason") });
    message = `Waived ${done.fines} fine${done.fines === 1 ? "" : "s"} (${formatNaira(done.totalKobo)}) for ${done.operators} operator${done.operators === 1 ? "" : "s"}.`;
  }, "");
  if (state.ok) return { ...state, message };
  // The reason box has its own name, apart from the reason boxes on each offence.
  const { reason, ...rest } = state.fieldErrors ?? {};
  return reason ? { ...state, fieldErrors: { ...rest, waiveReason: reason } } : state;
}

/** The ticked days and any part amounts, as one waiver. */
export async function waiveBalancesAction(operatorId: string, _: FormState, data: FormData): Promise<FormState> {
  const ctx = await requireCtx();
  let id: string;
  try {
    const days = data.getAll("day").map(String);
    id = (
      await waiveBalances(ctx, {
        operatorId,
        reason: data.get("reason") ?? undefined,
        note: data.get("note") ?? undefined,
        waiveFine: data.get("waiveFine") === "on",
        lines: days.map((chargeId) => ({
          chargeId,
          amount: data.get(`mode_${chargeId}`) === "part" ? String(data.get(`amount_${chargeId}`) ?? "") : undefined,
        })),
      })
    ).id;
  } catch (error) {
    return toState(error, ctx);
  }
  revalidatePath("/", "layout");
  redirect(`/waivers?show=${id}`);
}

export async function reverseWaiverAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => reverseWaiver(ctx, id, values(data)), "Waiver reversed. The days are owed again.");
}

export async function waiveFleetDayAction(_: FormState, data: FormData) {
  let message = "";
  const state = await perform(async (ctx) => {
    const result = await waiveFleetDay(ctx, values(data));
    message =
      result.operators === 0
        ? "Marked as a no-balance day. No unpaid balances were left to waive."
        : `Waived ${formatNaira(result.totalKobo)} for ${result.operators} operator${result.operators === 1 ? "" : "s"}.`;
  }, "");
  return state.ok ? { ...state, message } : state;
}

export async function setContributionRateAction(_: FormState, data: FormData) {
  return perform((ctx) => setContributionRate(ctx, values(data)), "Weekly contribution amount saved.");
}

export async function waiveContributionAction(_: FormState, data: FormData) {
  return perform((ctx) => waiveContribution(ctx, data.get("chargeId"), values(data)), "Week waived.");
}

export async function confirmSackingAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => confirmSacking(ctx, id, values(data)), "Sacking confirmed. The tricycle has been taken back and can be issued again once any repair is finished.");
}

export async function clearSackingAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => clearSackingAlert(ctx, id, values(data)), "Alert closed.");
}

export async function reinstateAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => reinstateOperator(ctx, id, values(data)), "Operator reinstated.");
}

export async function addNoBalanceDayAction(_: FormState, data: FormData) {
  return perform((ctx) => addNonCollectionDay(ctx, values(data)), "Date added.");
}

export async function removeNoBalanceDayAction(date: string, _: FormState) {
  return perform((ctx) => removeNonCollectionDay(ctx, date), "Date removed.");
}

export async function raiseLateWorkAction(_: FormState, data: FormData) {
  return perform((ctx) => raiseLateWork(ctx, values(data)), "Offence recorded. Someone else must confirm it.");
}

export async function changeRuleAction(_: FormState, data: FormData) {
  return perform((ctx) => changeRuleAmount(ctx, values(data)), "New fine saved.");
}

export async function scheduleMeetingAction(_: FormState, data: FormData) {
  return perform((ctx) => scheduleMeeting(ctx, values(data)), "Meeting scheduled.");
}

export async function cancelMeetingAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => cancelMeeting(ctx, id, values(data)), "Meeting cancelled.");
}

export async function attendanceAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => recordAttendance(ctx, id, values(data)), "");
}

export async function markAbsentAction(id: string, _: FormState) {
  return perform((ctx) => markRemainingAbsent(ctx, id), "");
}

export async function closeMeetingAction(id: string, _: FormState) {
  return perform((ctx) => closeMeeting(ctx, id), "Meeting closed. Any offences are waiting to be confirmed.");
}

export async function reportFaultAction(_: FormState, data: FormData) {
  let id: string | undefined;
  const state = await perform(async (ctx) => {
    id = (await reportFault(ctx, values(data)))?.id;
  }, "");
  if (!id) return state;
  redirect(`/workshop/${id}`);
}

export async function checkInServiceAction(id: string, _: FormState) {
  return perform((ctx) => checkInService(ctx, id), "Checked in.");
}

export async function rescheduleServiceAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => rescheduleService(ctx, id, values(data)), "Service moved.");
}

export async function completeWorkOrderAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => completeWorkOrder(ctx, id, values(data)), "Work completed.");
}

export async function cancelWorkOrderAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => cancelWorkOrder(ctx, id, values(data)), "Work order cancelled.");
}

export async function takeOutItemsAction(_: FormState, data: FormData): Promise<FormState> {
  const ctx = await requireCtx();
  let workOrderId: string;
  try {
    workOrderId = (await takeOutItems(ctx, values(data))).workOrderId;
  } catch (error) {
    return toState(error, ctx);
  }
  revalidatePath("/", "layout");
  redirect(`/workshop/${workOrderId}?taken=1`);
}

export async function returnPartAction(id: string, _: FormState) {
  return perform((ctx) => returnPart(ctx, id), "Part returned to the store.");
}

export async function createStockItemAction(_: FormState, data: FormData) {
  return perform((ctx) => createStockItem(ctx, values(data)), "Item added to the store.");
}

export async function receiveStockAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => receiveStock(ctx, id, values(data)), "Stock received.");
}

export async function updateStockItemAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => updateStockItem(ctx, id, values(data)), "Item saved.");
}

export async function adjustStockAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => adjustStock(ctx, id, values(data)), "Stock count saved.");
}

export async function correctReceiptAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => correctReceipt(ctx, id, values(data)), "Receipt taken back. Receive it again with the right figures.");
}

/* ---------- Expenses and loans ---------- */

export async function createAdvanceAction(_: FormState, data: FormData) {
  return perform((ctx) => createAdvance(ctx, values(data)), "Expense funds recorded.");
}

export async function recordExpenseAction(_: FormState, data: FormData) {
  let id: string | undefined;
  const state = await perform(async (ctx) => {
    id = (await recordExpense(ctx, values(data)))?.id;
  }, "");
  if (!id) return state;
  redirect(`/expenses/${id}?recorded=1`);
}

export async function finishAdvanceAction(id: string) {
  return perform((ctx) => finishAdvance(ctx, id), "Finished.");
}

export async function correctExpenseAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => correctExpense(ctx, id, values(data)), "Corrected.");
}

export async function removeExpenseAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => removeExpense(ctx, id, values(data)), "Removed and the money put back on the balance.");
}

export async function rejectExpenseAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => rejectExpense(ctx, id, values(data)), "Rejected. The money is back on the balance.");
}

export async function addExpenseLineAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => addExpenseLine(ctx, id, values(data)), "Saved.");
}

export async function voidExpenseLineAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => voidExpenseLine(ctx, id, values(data)), "Entry removed.");
}

export async function submitAdvanceAction(id: string) {
  return perform((ctx) => submitAdvance(ctx, id), "Sent for countersign.");
}

export async function countersignAdvanceAction(id: string) {
  return perform((ctx) => countersignAdvance(ctx, id), "Approved. It is now final.");
}

export async function sendBackAdvanceAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => sendBackAdvance(ctx, id, values(data)), "Sent back for correcting.");
}

export async function cancelAdvanceAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => cancelAdvance(ctx, id, values(data)), "Cancelled and the money put back.");
}

export async function grantLoanAction(_: FormState, data: FormData) {
  let id: string | undefined;
  const state = await perform(async (ctx) => {
    id = (await grantLoan(ctx, values(data)))?.id;
  }, "");
  if (!id) return state;
  // The loan's own page shows what is owed and where to take it back.
  redirect(`/loans/${id}?given=1`);
}

export async function requestLoanAction(_: FormState, data: FormData) {
  return perform((ctx) => requestLoan(ctx, values(data)), "Request sent to the Manager. No money moves until it is approved.");
}

export async function approveLoanRequestAction(id: string, _: FormState, data: FormData) {
  let loanId: string | undefined;
  const state = await perform(async (ctx) => {
    loanId = (await approveLoanRequest(ctx, id, values(data)))?.id;
  }, "");
  if (!loanId) return state;
  redirect(`/loans/${loanId}?given=1`);
}

export async function rejectLoanRequestAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => rejectLoanRequest(ctx, id, values(data)), "Request rejected.");
}

export async function withdrawLoanRequestAction(id: string, _: FormState) {
  return perform((ctx) => withdrawLoanRequest(ctx, id), "Request withdrawn.");
}

export async function cancelLoanAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => cancelLoan(ctx, id, values(data)), "Loan cancelled and the money put back.");
}

export async function approveAwardAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => approveAward(ctx, id, values(data)), "Award approved.");
}

export async function rejectAwardAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => rejectAward(ctx, id, values(data)), "Award rejected.");
}

export async function createTransferAction(_: FormState, data: FormData) {
  return perform((ctx) => createTransfer(ctx, values(data)), (transfer) => transfer.message);
}

export async function acceptTransferAction(id: string, _state: FormState, _data: FormData) {
  return perform((ctx) => acceptTransfer(ctx, id), "Handover accepted.");
}

export async function rejectTransferAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => rejectTransfer(ctx, id, values(data)), "Handover refused.");
}

export async function voidTransferAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => voidTransfer(ctx, id, values(data)), "Move reversed.");
}

export async function confirmBankDepositAction(id: string, _state: FormState, _data: FormData) {
  return perform((ctx) => confirmBankDeposit(ctx, id), "Confirmed.");
}

export async function confirmBankPaymentAction(id: string, _state: FormState, _data: FormData) {
  return perform((ctx) => confirmBankPayment(ctx, id), "Confirmed.");
}

export async function confirmBankItemsAction(_: FormState, data: FormData) {
  return perform(
    (ctx) => confirmBankItems(ctx, { items: data.getAll("item").map(String) }),
    ({ confirmed }) => (confirmed === 1 ? "1 confirmed." : `${confirmed} confirmed.`),
  );
}

export async function undoBankConfirmAction(kind: string, id: string, _state: FormState, _data: FormData) {
  return perform((ctx) => undoBankConfirm(ctx, { kind, id }), "Confirmation undone.");
}

export async function correctOpeningBalanceAction(_: FormState, data: FormData) {
  return perform((ctx) => correctOpeningBalance(ctx, values(data)), "Opening balance corrected.");
}

export async function correctReconciliationAction(id: string, _: FormState, data: FormData) {
  return perform((ctx) => correctReconciliation(ctx, id, values(data)), "Statement figure corrected.");
}

export async function setOpeningBalanceAction(_: FormState, data: FormData) {
  return perform((ctx) => setOpeningBalance(ctx, values(data)), "Opening balance saved.");
}

export async function recordReconciliationAction(_: FormState, data: FormData) {
  return perform((ctx) => recordReconciliation(ctx, values(data)), "Reconciliation saved.");
}

export async function markNoticesReadAction(_state: FormState, _data: FormData) {
  return perform((ctx) => markMyNoticesRead(ctx), "Marked as read.");
}

export async function markAllNotificationsReadAction(_state: FormState, _data: FormData) {
  return perform((ctx) => markAllRead(ctx), "All marked as read.");
}

/** Marks a notification read and goes where it leads. */
export async function openNotificationAction(id: string) {
  const ctx = await requireCtx();
  const inbox = isStaff(ctx.actor.role) ? "/notifications" : "/me/notifications";
  let link: string | null = null;
  try {
    ({ link } = await openNotification(ctx, id));
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
  }
  revalidatePath("/", "layout");
  // Checked again here, so a bad link saved by any route can never send someone off Jayngol.
  redirect(link && isAppLink(link) ? link : inbox);
}

/** Marks updates read, or puts them away from Home. The menu's dot follows. */
export async function saveUpdatesSeenAction({ read = [], away = [] }: { read?: string[]; away?: string[] }) {
  const ctx = await requireCtx();
  try {
    await saveUpdatesSeen(ctx, read, "done");
    await saveUpdatesSeen(ctx, away, "skipped");
  } catch {
    return false;
  }
  revalidatePath("/", "layout");
  return true;
}

/** Remembers a finished or skipped Guide tour. Nothing on the page waits on it. */
export async function saveTourProgressAction(tourId: string, status: "done" | "skipped") {
  const ctx = await requireCtx();
  try {
    await saveTourProgress(ctx, tourId, status);
    return true;
  } catch {
    return false;
  }
}
