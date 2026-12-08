import "katex/dist/katex.min.css";
import React from "react";
import { manuscriptContentToHtml } from "../utils/manuscriptMath";

interface MathematicsContentPreviewProps {
  content: string;
}

const MathematicsContentPreview: React.FC<MathematicsContentPreviewProps> = ({ content }) => (
  <div className="manuscript-math-preview min-h-[720px] px-2 py-5" dangerouslySetInnerHTML={{ __html: manuscriptContentToHtml(content) }} />
);

export default MathematicsContentPreview;
