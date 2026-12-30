import AlertCircle from '@/assets/icons/AlertCircle.svg?raw'
import AlertTriangle from '@/assets/icons/AlertTriangle.svg?raw'
import ArrowLeft from '@/assets/icons/ArrowLeft.svg?raw'
import ArrowRight from '@/assets/icons/ArrowRight.svg?raw'
import Check from '@/assets/icons/Check.svg?raw'
import CheckCircle2 from '@/assets/icons/CheckCircle2.svg?raw'
import ChevronDown from '@/assets/icons/ChevronDown.svg?raw'
import ChevronLeft from '@/assets/icons/ChevronLeft.svg?raw'
import ChevronRight from '@/assets/icons/ChevronRight.svg?raw'
import CirclePlus from '@/assets/icons/CirclePlus.svg?raw'
import Clock3 from '@/assets/icons/Clock3.svg?raw'
import Download from '@/assets/icons/Download.svg?raw'
import Ellipsis from '@/assets/icons/Ellipsis.svg?raw'
import ExternalLink from '@/assets/icons/ExternalLink.svg?raw'
import Eye from '@/assets/icons/Eye.svg?raw'
import EyeOff from '@/assets/icons/EyeOff.svg?raw'
import Headphones from '@/assets/icons/Headphones.svg?raw'
import Heart from '@/assets/icons/Heart.svg?raw'
import HelpCircle from '@/assets/icons/HelpCircle.svg?raw'
import History from '@/assets/icons/History.svg?raw'
import House from '@/assets/icons/House.svg?raw'
import Info from '@/assets/icons/Info.svg?raw'
import ListMusic from '@/assets/icons/ListMusic.svg?raw'
import LockKeyhole from '@/assets/icons/LockKeyhole.svg?raw'
import LogIn from '@/assets/icons/LogIn.svg?raw'
import LogOut from '@/assets/icons/LogOut.svg?raw'
import MessageCircle from '@/assets/icons/MessageCircle.svg?raw'
import MoreHorizontal from '@/assets/icons/MoreHorizontal.svg?raw'
import Music2 from '@/assets/icons/Music2.svg?raw'
import Play from '@/assets/icons/Play.svg?raw'
import Plus from '@/assets/icons/Plus.svg?raw'
import Search from '@/assets/icons/Search.svg?raw'
import Send from '@/assets/icons/Send.svg?raw'
import Settings from '@/assets/icons/Settings.svg?raw'
import Share2 from '@/assets/icons/Share2.svg?raw'
import SkipForward from '@/assets/icons/SkipForward.svg?raw'
import Sparkles from '@/assets/icons/Sparkles.svg?raw'
import Trash2 from '@/assets/icons/Trash2.svg?raw'
import User from '@/assets/icons/User.svg?raw'
import Users from '@/assets/icons/Users.svg?raw'
import Volume2 from '@/assets/icons/Volume2.svg?raw'
import VolumeX from '@/assets/icons/VolumeX.svg?raw'
import Wifi from '@/assets/icons/Wifi.svg?raw'
import WifiOff from '@/assets/icons/WifiOff.svg?raw'
import X from '@/assets/icons/X.svg?raw'
import { css } from '@/styles'
import { muted } from '@/theme'

export const icons = {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CirclePlus,
  Clock3,
  Download,
  Ellipsis,
  ExternalLink,
  Eye,
  EyeOff,
  Headphones,
  Heart,
  HelpCircle,
  History,
  House,
  Info,
  ListMusic,
  LockKeyhole,
  LogIn,
  LogOut,
  MessageCircle,
  MoreHorizontal,
  Music2,
  Play,
  Plus,
  Search,
  Send,
  Settings,
  Share2,
  SkipForward,
  Sparkles,
  Trash2,
  User,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
}

export type IconName = keyof typeof icons

export function Icon(props: { name: IconName, size?: number, color?: string }) {
  return (
    <span
      class="icon"
      aria-hidden="true"
      style={css({ width: `${props.size ?? 20}px`, height: `${props.size ?? 20}px`, color: props.color ?? muted })}
      innerHTML={icons[props.name]}
    />
  )
}
