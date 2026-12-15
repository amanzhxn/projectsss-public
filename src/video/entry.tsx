import { Composition, registerRoot } from "remotion";
import { TitanVideo, type VideoProps } from "./Video";
import { dimensionsFor, durationOf, FPS, HEIGHT, WIDTH } from "./model";

function Root() {
  return (
    <Composition
      id="Titan"
      component={TitanVideo}
      width={WIDTH}
      height={HEIGHT}
      fps={FPS}
      durationInFrames={90}
      defaultProps={
        {
          scenes: [
            { text: "ТИТАН", duration: 3, image: null, color: "#d5f28a" },
          ],
        } as VideoProps
      }
      calculateMetadata={({ props }) => ({
        ...dimensionsFor(props.format),
        durationInFrames: durationOf(props.scenes),
      })}
    />
  );
}
registerRoot(Root);
