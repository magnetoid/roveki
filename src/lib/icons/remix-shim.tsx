/**
 * Drop-in shim for `@remixicon/react`, backed by FontAwesome (Free Solid).
 *
 * The build aliases `@remixicon/react` → this module (see next.config + tsconfig
 * paths), so every existing `import { RiXxx } from "@remixicon/react"` keeps
 * working unchanged but renders a FontAwesome glyph. One mapping, zero call-site
 * rewrites. FA base CSS is loaded once in the root layout; autoAddCss is off.
 */
import * as React from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { config, type IconDefinition } from "@fortawesome/fontawesome-svg-core";
import {
  faSquarePlus, faPlus, faTriangleExclamation, faCircleArrowDown, faChevronDown, faArrowRotateLeft, faEllipsis,
  faArrowDown, faArrowLeft, faChevronLeft, faArrowRight, faChevronRight, faArrowUp, faCircleArrowUp,
  faArrowsUpDown, faChevronUp, faCreditCard, faChartColumn, faBold, faBookOpen, faCube, faBuilding,
  faCalculator, faCalendarDays, faCalendarCheck, faCalendarDay, faCalendarWeek, faComment, faComments,
  faCheck, faCircle, faCircleCheck, faClipboard, faCircleXmark, faXmark, faCloud, faCoins, faRightLeft,
  faArrowPointer, faHeadset, faGaugeHigh, faTrashCan, faQuoteLeft, faCloudArrowDown, faDownload,
  faGripVertical, faPen, faPenToSquare, faCircleExclamation, faLeftRight, faArrowUpRightFromSquare,
  faEye, faCopy, faFileLines, faFlask, faDiagramProject, faCompress, faExpand, faGift, faCodeBranch, faCode, faCodeMerge,
  faGlobe, faGraduationCap, faUsers, faHeading, faInbox, faCircleInfo, faItalic, faKey, faTableColumns,
  faLightbulb, faLink, faListCheck, faListOl, faListUl, faSpinner, faLock, faRightFromBracket, faRotateLeft,
  faWandMagicSparkles, faEnvelope, faLocationDot, faMessage, faCircleDollarToSlot, faBell, faPalette,
  faCirclePause, faPencil, faPhone, faPlug, faTag, faPrint, faWaveSquare, faThumbtack, faArrowsRotate,
  faHeartPulse,
  faReply, faRobot, faRoute, faFloppyDisk, faMagnifyingGlass, faPaperPlane, faGear, faHandshake,
  faShieldHalved, faBagShopping, faCartShopping, faLayerGroup, faStar, faNoteSticky, faBullseye, faClock,
  faStopwatch, faLanguage, faUpload, faUser, faUserPlus, faUserCheck, faCrown, faShareNodes,
  faCircleQuestion, faCommentDots, faBug, faCamera, faBullhorn,
  faMicrophone, faMicrophoneSlash, faVolumeHigh, faVolumeXmark, faRepeat,
  faServer, faDatabase, faMicrochip,
  faFlag, faCompass, faBookmark, faPuzzlePiece, faSun,
} from "@fortawesome/free-solid-svg-icons";

// FA base CSS is imported in the root layout; don't let FA inject it at runtime.
config.autoAddCss = false;

export interface RemixIconProps {
  className?: string;
  style?: React.CSSProperties;
  title?: string;
  onClick?: React.MouseEventHandler<SVGSVGElement>;
  "aria-hidden"?: boolean | "true" | "false";
}

export type RemixiconComponentType = (props: RemixIconProps) => React.ReactElement;

type FAStyle = React.ComponentProps<typeof FontAwesomeIcon>["style"];

function icon(def: IconDefinition): RemixiconComponentType {
  const Comp = ({ className, style, title, onClick, ...rest }: RemixIconProps) => (
    <FontAwesomeIcon icon={def} className={className} style={style as FAStyle} title={title} onClick={onClick} {...rest} />
  );
  return Comp;
}
export const RiAddBoxLine = icon(faSquarePlus);
export const RiAddLine = icon(faPlus);
export const RiAlertLine = icon(faTriangleExclamation);
export const RiArrowDownCircleLine = icon(faCircleArrowDown);
export const RiArrowDownSLine = icon(faChevronDown);
export const RiMoreLine = icon(faEllipsis);
export const RiArrowGoBackLine = icon(faArrowRotateLeft);
export const RiArrowLeftDownLine = icon(faArrowDown);
export const RiArrowLeftLine = icon(faArrowLeft);
export const RiArrowLeftSLine = icon(faChevronLeft);
export const RiArrowRightDownLine = icon(faArrowDown);
export const RiArrowRightLine = icon(faArrowRight);
export const RiArrowRightSLine = icon(faChevronRight);
export const RiArrowRightUpLine = icon(faArrowUp);
export const RiArrowUpCircleLine = icon(faCircleArrowUp);
export const RiArrowUpDownLine = icon(faArrowsUpDown);
export const RiArrowUpSLine = icon(faChevronUp);
export const RiBankCardLine = icon(faCreditCard);
export const RiBarChartLine = icon(faChartColumn);
export const RiBold = icon(faBold);
export const RiBookOpenLine = icon(faBookOpen);
/* Section icons for the in-app guides. */
export const RiFlagLine = icon(faFlag);
export const RiCompass3Line = icon(faCompass);
export const RiBookmarkLine = icon(faBookmark);
export const RiPuzzleLine = icon(faPuzzlePiece);
export const RiBox3Line = icon(faCube);
export const RiBuilding2Line = icon(faBuilding);
export const RiCalculatorLine = icon(faCalculator);
export const RiCalendar2Line = icon(faCalendarDays);
export const RiCalendarCheckLine = icon(faCalendarCheck);
export const RiCalendarEventLine = icon(faCalendarDay);
export const RiCalendarScheduleLine = icon(faCalendarWeek);
export const RiChat1Line = icon(faComment);
export const RiChat3Line = icon(faComments);
export const RiCheckLine = icon(faCheck);
export const RiCheckboxBlankCircleLine = icon(faCircle);
export const RiCheckboxCircleFill = icon(faCircleCheck);
export const RiCheckboxCircleLine = icon(faCircleCheck);
export const RiCircleLine = icon(faCircle);
export const RiClipboardLine = icon(faClipboard);
export const RiCloseCircleLine = icon(faCircleXmark);
export const RiCloseLine = icon(faXmark);
export const RiCloudLine = icon(faCloud);
export const RiCoinsLine = icon(faCoins);
export const RiContractLeftRightLine = icon(faRightLeft);
export const RiCursorLine = icon(faArrowPointer);
export const RiCustomerService2Line = icon(faHeadset);
export const RiFeedbackLine = icon(faCommentDots);
export const RiBugLine = icon(faBug);
export const RiMegaphoneLine = icon(faBullhorn);
export const RiCameraLine = icon(faCamera);
export const RiDashboardLine = icon(faGaugeHigh);
export const RiDeleteBinLine = icon(faTrashCan);
export const RiDoubleQuotesL = icon(faQuoteLeft);
export const RiDownloadCloud2Line = icon(faCloudArrowDown);
export const RiDownloadLine = icon(faDownload);
export const RiDraggable = icon(faGripVertical);
export const RiEdit2Line = icon(faPen);
export const RiEditBoxLine = icon(faPenToSquare);
export const RiErrorWarningLine = icon(faCircleExclamation);
export const RiExpandLeftRightLine = icon(faLeftRight);
export const RiExternalLinkLine = icon(faArrowUpRightFromSquare);
export const RiEyeLine = icon(faEye);
export const RiCodeSSlashLine = icon(faCode);
export const RiFileCopyLine = icon(faCopy);
export const RiFileDownloadLine = icon(faDownload);
export const RiFileList2Line = icon(faFileLines);
export const RiFileList3Line = icon(faFileLines);
export const RiFileTextLine = icon(faFileLines);
export const RiFlaskLine = icon(faFlask);
export const RiFlowChart = icon(faDiagramProject);
export const RiFullscreenExitLine = icon(faCompress);
export const RiFullscreenLine = icon(faExpand);
export const RiGiftLine = icon(faGift);
export const RiGitBranchLine = icon(faCodeBranch);
export const RiGitMergeLine = icon(faCodeMerge);
export const RiGlobalLine = icon(faGlobe);
export const RiGraduationCapLine = icon(faGraduationCap);
export const RiGroupLine = icon(faUsers);
export const RiH2 = icon(faHeading);
export const RiInboxLine = icon(faInbox);
export const RiInformationLine = icon(faCircleInfo);
export const RiItalic = icon(faItalic);
export const RiKey2Line = icon(faKey);
export const RiLayoutLeftLine = icon(faTableColumns);
export const RiLightbulbLine = icon(faLightbulb);
export const RiLink = icon(faLink);
export const RiListCheck2 = icon(faListCheck);
export const RiListOrdered = icon(faListOl);
export const RiListUnordered = icon(faListUl);
export const RiLoader4Line = icon(faSpinner);
export const RiLockLine = icon(faLock);
export const RiLogoutBoxRLine = icon(faRightFromBracket);
export const RiLoopLeftLine = icon(faRotateLeft);
export const RiRepeatLine = icon(faRepeat);
export const RiMagicLine = icon(faWandMagicSparkles);
export const RiMailLine = icon(faEnvelope);
export const RiMapPinLine = icon(faLocationDot);
export const RiMessage2Line = icon(faMessage);
export const RiMoneyDollarCircleLine = icon(faCircleDollarToSlot);
export const RiNotification3Line = icon(faBell);
export const RiNotificationBadgeLine = icon(faBell);
export const RiPaletteLine = icon(faPalette);
export const RiPauseCircleLine = icon(faCirclePause);
export const RiPencilLine = icon(faPencil);
export const RiPhoneLine = icon(faPhone);
export const RiPlugLine = icon(faPlug);
export const RiSunLine = icon(faSun);
export const RiPriceTag3Line = icon(faTag);
export const RiPrinterLine = icon(faPrint);
export const RiPulseLine = icon(faWaveSquare);
export const RiHeartPulseLine = icon(faHeartPulse);
export const RiServerLine = icon(faServer);
export const RiDatabase2Line = icon(faDatabase);
export const RiCpuLine = icon(faMicrochip);
export const RiPushpin2Line = icon(faThumbtack);
export const RiQuestionLine = icon(faCircleQuestion);
export const RiRefreshLine = icon(faArrowsRotate);
export const RiReplyLine = icon(faReply);
export const RiRobot2Line = icon(faRobot);
export const RiMicLine = icon(faMicrophone);
export const RiMicOffLine = icon(faMicrophoneSlash);
export const RiVolumeUpLine = icon(faVolumeHigh);
export const RiVolumeMuteLine = icon(faVolumeXmark);
export const RiRouteLine = icon(faRoute);
export const RiSaveLine = icon(faFloppyDisk);
export const RiSearchLine = icon(faMagnifyingGlass);
export const RiSendPlaneLine = icon(faPaperPlane);
export const RiSettings3Line = icon(faGear);
export const RiShakeHandsLine = icon(faHandshake);
export const RiShieldCheckLine = icon(faShieldHalved);
export const RiShoppingBag3Line = icon(faBagShopping);
export const RiShoppingBagLine = icon(faBagShopping);
export const RiShoppingCartLine = icon(faCartShopping);
export const RiSparkling2Line = icon(faWandMagicSparkles);
export const RiStackLine = icon(faLayerGroup);
export const RiStarLine = icon(faStar);
export const RiStickyNoteLine = icon(faNoteSticky);
export const RiTargetLine = icon(faBullseye);
export const RiTeamLine = icon(faUsers);
export const RiTimeLine = icon(faClock);
export const RiTimerLine = icon(faStopwatch);
export const RiTranslate2 = icon(faLanguage);
export const RiUploadLine = icon(faUpload);
export const RiUser3Line = icon(faUser);
export const RiUserAddLine = icon(faUserPlus);
export const RiUserFollowLine = icon(faUserCheck);
export const RiVipCrownLine = icon(faCrown);
export const RiWebhookLine = icon(faShareNodes);
