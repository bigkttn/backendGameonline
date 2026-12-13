import createElement, {
  type IconNode,
} from "lucide/dist/esm/createElement.js";
import AlertCircle from "lucide/dist/esm/icons/circle-alert.js";
import Armchair from "lucide/dist/esm/icons/armchair.js";
import Award from "lucide/dist/esm/icons/award.js";
import Bot from "lucide/dist/esm/icons/bot.js";
import Box from "lucide/dist/esm/icons/box.js";
import Briefcase from "lucide/dist/esm/icons/briefcase.js";
import Building2 from "lucide/dist/esm/icons/building-2.js";
import CheckCircle2 from "lucide/dist/esm/icons/circle-check.js";
import ChevronDown from "lucide/dist/esm/icons/chevron-down.js";
import ChevronUp from "lucide/dist/esm/icons/chevron-up.js";
import Clock from "lucide/dist/esm/icons/clock.js";
import Coffee from "lucide/dist/esm/icons/coffee.js";
import Compass from "lucide/dist/esm/icons/compass.js";
import Copy from "lucide/dist/esm/icons/copy.js";
import DoorOpen from "lucide/dist/esm/icons/door-open.js";
import Download from "lucide/dist/esm/icons/download.js";
import Eye from "lucide/dist/esm/icons/eye.js";
import EyeOff from "lucide/dist/esm/icons/eye-off.js";
import Filter from "lucide/dist/esm/icons/funnel.js";
import Gamepad2 from "lucide/dist/esm/icons/gamepad-2.js";
import Hand from "lucide/dist/esm/icons/hand.js";
import Headphones from "lucide/dist/esm/icons/headphones.js";
import History from "lucide/dist/esm/icons/history.js";
import Info from "lucide/dist/esm/icons/info.js";
import KeyRound from "lucide/dist/esm/icons/key-round.js";
import Lightbulb from "lucide/dist/esm/icons/lightbulb.js";
import Lock from "lucide/dist/esm/icons/lock.js";
import LockOpen from "lucide/dist/esm/icons/lock-open.js";
import LogIn from "lucide/dist/esm/icons/log-in.js";
import LogOut from "lucide/dist/esm/icons/log-out.js";
import MapIcon from "lucide/dist/esm/icons/map.js";
import MapPin from "lucide/dist/esm/icons/map-pin.js";
import Maximize2 from "lucide/dist/esm/icons/maximize-2.js";
import MessageSquare from "lucide/dist/esm/icons/message-square.js";
import Mic from "lucide/dist/esm/icons/mic.js";
import MicOff from "lucide/dist/esm/icons/mic-off.js";
import Minimize2 from "lucide/dist/esm/icons/minimize-2.js";
import MonitorOff from "lucide/dist/esm/icons/monitor-off.js";
import MonitorUp from "lucide/dist/esm/icons/monitor-up.js";
import Palette from "lucide/dist/esm/icons/palette.js";
import PanelRightClose from "lucide/dist/esm/icons/panel-right-close.js";
import PanelRightOpen from "lucide/dist/esm/icons/panel-right-open.js";
import Plus from "lucide/dist/esm/icons/plus.js";
import RotateCcw from "lucide/dist/esm/icons/rotate-ccw.js";
import Search from "lucide/dist/esm/icons/search.js";
import Send from "lucide/dist/esm/icons/send.js";
import Settings from "lucide/dist/esm/icons/settings.js";
import ShieldCheck from "lucide/dist/esm/icons/shield-check.js";
import SlidersHorizontal from "lucide/dist/esm/icons/sliders-horizontal.js";
import Smile from "lucide/dist/esm/icons/smile.js";
import Sparkles from "lucide/dist/esm/icons/sparkles.js";
import UserPlus from "lucide/dist/esm/icons/user-plus.js";
import UserRoundCog from "lucide/dist/esm/icons/user-round-cog.js";
import Users from "lucide/dist/esm/icons/users.js";
import Video from "lucide/dist/esm/icons/video.js";
import Volume2 from "lucide/dist/esm/icons/volume-2.js";
import VolumeX from "lucide/dist/esm/icons/volume-x.js";
import X from "lucide/dist/esm/icons/x.js";

export const Icons = {
  AlertCircle,
  Armchair,
  Award,
  Bot,
  Box,
  Briefcase,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Coffee,
  Compass,
  Copy,
  DoorOpen,
  Download,
  Eye,
  EyeOff,
  Filter,
  Gamepad2,
  Hand,
  Headphones,
  History,
  Info,
  KeyRound,
  Lightbulb,
  Lock,
  LockOpen,
  LogIn,
  LogOut,
  MapIcon,
  MapPin,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  Palette,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RotateCcw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Smile,
  Sparkles,
  UserPlus,
  UserRoundCog,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
} as const;

export function makeIcon(
  icon: IconNode,
  className = "w-4 h-4 shrink-0"
): SVGElement {
  return createElement(icon, {
    class: className,
    "aria-hidden": "true",
  });
}

export function iconMarkup(
  icon: IconNode,
  className = "w-4 h-4 shrink-0"
): string {
  return makeIcon(icon, className).outerHTML;
}
