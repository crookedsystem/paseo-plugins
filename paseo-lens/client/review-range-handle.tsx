import type { ReactNode } from "react";
import { Platform, Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import type { ReviewLinePosition } from "../shared/review-range";
import { reviewRangeHandleStyle, type useReviewRange } from "./use-review-range";

export function ReviewRangeHandle({ controller, position, label, style, children }: {
  controller: ReturnType<typeof useReviewRange>;
  position: ReviewLinePosition;
  label: string;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const handle = controller.handleProps(position);
  if (Platform.OS === "web") {
    return (
      <Pressable {...handle} accessibilityRole="button" accessibilityLabel={label} style={[style, reviewRangeHandleStyle]}>
        {children}
      </Pressable>
    );
  }

  // Pressable owns its responder callbacks, so capture a drag on a wrapping View.
  return (
    <View {...handle}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} style={style} onPress={(event) => {
        event.stopPropagation();
        controller.select(position);
      }}>
        {children}
      </Pressable>
    </View>
  );
}
