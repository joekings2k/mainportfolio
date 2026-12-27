import SectionHead from "./sections/sectionHead";
import Masthead from "./sections/masthead";
import SpecSheet from "./sections/specSheet";
import Intro from "./sections/intro";
import Highlights from "./sections/highlights";
import NowStrip from "./sections/nowStrip";

import Signoff from "./sections/signoff";

// The dark background is painted by EyeDive, which this section slides over.
const About = () => {
  return (
    <div className="w-full">
      <div className="text-[#F4F1EA]" data-theme="dark">
        <main className="max-w-[1280px] mx-auto px-6 md:px-14 py-24 md:py-32">
          <SectionHead />
          <Masthead />
          <SpecSheet />
          <div className="flex flex-col gap-[72px]">
            <Intro />
            <Highlights />
            <NowStrip />
            {/* <Principles /> */}
            <Signoff />
          </div>
        </main>
      </div>
    </div>
  );
};

export default About;
