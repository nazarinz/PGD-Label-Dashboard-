import {
  ArrowRight, Badge, CalendarCheck, CalendarDays, CalendarRange, ChartLine, ChevronRight,
  CircleAlert, CircleCheck, Info, CircleUser, ClipboardList, ClipboardPenLine,
  Clock, FileUp, History, LayoutDashboard, Menu, Package, Printer, Radar, Search,
  Upload, Users, X,
} from 'lucide-react';

const icons = {
  account_circle: CircleUser,
  arrow_forward: ArrowRight,
  assignment: ClipboardList,
  assignment_ind: ClipboardPenLine,
  badge: Badge,
  calendar_month: CalendarDays,
  chevron_right: ChevronRight,
  close: X,
  event: CalendarRange,
  event_available: CalendarCheck,
  group: Users,
  history: History,
  info: Info,
  inventory_2: Package,
  menu: Menu,
  monitoring: ChartLine,
  pending_actions: ClipboardList,
  print: Printer,
  priority_high: CircleAlert,
  radar: Radar,
  schedule: Clock,
  search: Search,
  space_dashboard: LayoutDashboard,
  task_alt: CircleCheck,
  upload: Upload,
  upload_file: FileUp,
} as const;

export type NavIconName = keyof typeof icons;

export function NavIcon({ name }: { name: NavIconName }) {
  const Icon = icons[name];
  return <Icon aria-hidden="true" size={19} strokeWidth={1.75} className="shrink-0" />;
}
