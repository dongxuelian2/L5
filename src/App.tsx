import { useEffect, useState } from "react";
import WorkspaceApp from "./workspace/WorkspaceApp";

export default function App() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const update = () => setHash(window.location.hash);
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  const [route, search = ""] = hash.replace(/^#\/?/, "").split("?");
  const path = route.split("/").filter(Boolean);
  return <WorkspaceApp key={path[0] === "workspaces" ? path[1] : path[0]} path={path} search={search} />;
}
