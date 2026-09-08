import { redirect } from "next/navigation";

// Live chat is now unified into the Inbox (chat is a channel there). The
// threaded session view still lives at /chat/[id]; this list redirects.
export default function ChatListPage() {
  redirect("/inbox?channel=chat");
}
