export const en = {
  'app.name': 'NIVENXA Living',
  'nav.home': 'Home', 'nav.maintenance': 'Maintenance', 'nav.water': 'Water', 'nav.payments': 'Payments', 'nav.ledger': 'Ledger', 'nav.profile': 'Profile',
  'login.title': 'Sign in', 'login.email': 'Email address', 'login.sendCode': 'Send code', 'login.code': '6-digit code', 'login.verify': 'Verify and sign in',
  'login.error.email': 'Enter a valid email address.', 'login.error.code': 'Enter the 6-digit code from your email.',
  'select.apartment': 'Choose your apartment', 'select.flat': 'Choose your flat', 'select.none': 'You are not a member of any apartment yet.',
  'dash.title': 'Your flat', 'dash.outstanding': 'Outstanding', 'dash.totalDue': 'Total billed', 'dash.period': 'Billing period', 'dash.due': 'Due date', 'dash.lastPayment': 'Last payment', 'dash.noPeriod': 'No bill has been published yet.',
  'status.unpaid': 'Unpaid', 'status.partial': 'Partly paid', 'status.paid': 'Paid', 'status.not_billed': 'Not billed',
  'maint.title': 'Maintenance', 'maint.summary': 'Current maintenance bill', 'maint.empty': 'Nothing to show yet.',
  'water.title': 'Water', 'water.summary': 'Water billing', 'water.empty': 'Water details will appear here once the bill is published.',
  'pay.title': 'Payment history', 'pay.empty': 'No payments recorded.', 'pay.receipt': 'Receipt',
  'ledger.title': 'Flat ledger', 'ledger.opening': 'Opening balance', 'ledger.closing': 'Closing balance', 'ledger.bill': 'Bill', 'ledger.payment': 'Payment', 'ledger.advanceNote': 'A negative balance means an advance is on file.',
  'profile.title': 'Profile', 'profile.language': 'Language', 'profile.signOut': 'Sign out', 'profile.role': 'Role',
  'role.admin': 'Administrator', 'role.treasurer': 'Treasurer', 'role.owner': 'Resident',
  'error.generic': 'Something went wrong. Please try again.', 'error.unauthenticated': 'Please sign in again.', 'error.forbidden': 'You do not have access to this.',
  'common.retry': 'Try again', 'common.loading': 'Loading', 'common.demoBanner': 'Demonstration data: this is not your real account, bill or payment.', 'common.demo': 'Demonstration data',
} as const
export type MessageKey = keyof typeof en
