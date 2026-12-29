import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Alert,
  Animated,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {MarkdownView} from '../components/MarkdownView';
import {
  Button,
  nextProblemStatus,
  ProblemStatusButton,
  TextLink,
} from '../components/ui';
import {
  contentRevision,
  getLesson,
  getProblem,
  isBundled,
  leetcodeUrl,
  revertLesson,
} from '../content';
import {canRevert, isProtected, splitSections} from '../contentModel';
import type {StackProps} from '../navigation';
import {
  getLessonStatuses,
  getProblemStatuses,
  getSettledIds,
  markLessonOpened,
  setLessonStatus,
  setProblemStatus,
  setSettled,
  listNotes,
  noteCounts,
} from '../storage/db';
import {emitChange, useDbValue} from '../storage/events';
import {getProfile, setLastLesson} from '../storage/settings';
import {StudySheet} from '../components/AiSheets';
import {buildProblemPrompt, buildSectionPrompt} from '../promptKit';
import {colors, common, difficultyColor} from '../theme';

function HeaderLink({label, onPress}: {label: string; onPress: () => void}) {
  return (
    <Pressable
      onPress={onPress}
      style={styles.headerLinkBox}
      accessibilityRole="button">
      <Text style={styles.headerLink}>{label}</Text>
    </Pressable>
  );
}

interface StudyTarget {
  section: string; // '' = whole lesson
  title: string;
  text: string;
  problemSlug?: string;
}

function StudyLink({
  label,
  count,
  onPress,
}: {
  label: string;
  count: number;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={styles.study}
      accessibilityRole="button"
      accessibilityLabel={`${label}${count ? `, ${count} notes` : ''}`}>
      <Text style={styles.studyText}>✦ {label}</Text>
      {count > 0 && (
        <View style={styles.countPill}>
          <Text style={styles.countText}>{count} notes</Text>
        </View>
      )}
    </Pressable>
  );
}

export function LessonScreen({route, navigation}: StackProps<'Lesson'>) {
  const {lessonId} = route.params;
  const rev = useDbValue(contentRevision, []);
  // Reading progress: scroll offset (native driver) over the scrollable height.
  const scrollY = useRef(new Animated.Value(0)).current;
  const [viewH, setViewH] = useState(0);
  const [contentH, setContentH] = useState(0);
  const scrollable = Math.max(1, contentH - viewH);
  const readProgress = scrollY.interpolate({
    inputRange: [0, scrollable],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });
  const onScroll = useMemo(
    () =>
      Animated.event([{nativeEvent: {contentOffset: {y: scrollY}}}], {
        useNativeDriver: true,
      }),
    [scrollY],
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const lesson = useMemo(() => getLesson(lessonId), [lessonId, rev]);
  const sections = useMemo(
    () => (lesson ? splitSections(lesson.body) : []),
    [lesson],
  );
  const status = useDbValue(() => getLessonStatuses()[lessonId], [lessonId]);
  const settled = useDbValue(
    () => getSettledIds().includes(lessonId),
    [lessonId],
  );
  const problemStatuses = useDbValue(getProblemStatuses, []);

  useEffect(() => {
    if (!getLesson(lessonId)) {
      return;
    }
    markLessonOpened(lessonId);
    setLastLesson(lessonId);
    emitChange();
  }, [lessonId]);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: lesson?.title ?? 'Lesson',
      headerRight: lesson
        ? () => (
            <HeaderLink
              label="Discuss"
              onPress={() =>
                navigation.navigate('Chat', {
                  lessonId: lesson.id,
                  mode: 'discuss',
                })
              }
            />
          )
        : undefined,
    });
  }, [navigation, lesson]);

  const counts = useDbValue(() => noteCounts(lessonId), [lessonId]);
  const [study, setStudy] = useState<StudyTarget | null>(null);
  const studyNotes = useDbValue(
    () => (study ? listNotes(lessonId, study.section) : []),
    [lessonId, study?.section],
  );
  const studyPrompt = useMemo(() => {
    if (!study || !lesson) {
      return '';
    }
    if (study.problemSlug) {
      return buildProblemPrompt({
        lesson,
        problemTitle: study.title,
        problemSlug: study.problemSlug,
        profile: getProfile(),
        notes: studyNotes,
      });
    }
    return buildSectionPrompt({
      lesson,
      section: study.section || null,
      sectionText: study.text,
      profile: getProfile(),
      notes: studyNotes,
    });
  }, [study, lesson, studyNotes]);

  if (!lesson) {
    return (
      <View style={[common.screen, styles.pad]}>
        <Text style={common.body}>Lesson not found.</Text>
      </View>
    );
  }

  const done = status === 'done';
  const locked = isProtected(status, settled);
  const refreshed = canRevert(lesson, isBundled(lesson.id));

  const confirmRevert = () =>
    Alert.alert(
      'Revert to reviewed version?',
      'The AI-refreshed text is removed from this phone and the bundled, hand-reviewed lesson comes back. Sync will not bring this version back. Mark the lesson done or settled if you never want a later refresh either.',
      [
        {text: 'Cancel', style: 'cancel'},
        {
          text: 'Revert',
          style: 'destructive',
          onPress: () => revertLesson(lesson.id),
        },
      ],
    );

  return (
    <View style={common.screen}>
      <ReadingBar progress={readProgress} />
      <Animated.ScrollView
        style={common.screen}
        contentContainerStyle={styles.pad}
        scrollEventThrottle={16}
        onLayout={e => setViewH(e.nativeEvent.layout.height)}
        onContentSizeChange={(_w, h) => setContentH(h)}
        onScroll={onScroll}>
        <Text style={common.muted}>{lesson.module}</Text>
        <Text style={[common.h1, styles.title]}>{lesson.title}</Text>
        <StudyLink
          label="Study this lesson with any AI"
          count={counts[''] ?? 0}
          onPress={() =>
            setStudy({section: '', title: lesson.title, text: lesson.body})
          }
        />

        {lesson.source === 'ai' && (
          <View style={[common.card, styles.badge]}>
            <Text style={styles.badgeTitle}>
              {refreshed
                ? `Refreshed by AI (v${lesson.version})`
                : 'AI-generated, not reviewed'}
            </Text>
            {lesson.reason ? (
              <Text style={common.muted}>{lesson.reason}</Text>
            ) : null}
            {refreshed && !locked && (
              <Button
                title="Revert to reviewed version"
                kind="secondary"
                onPress={confirmRevert}
              />
            )}
          </View>
        )}
        {locked && (
          <Text style={[common.muted, styles.protected]}>
            {done
              ? 'Protected: done lessons are never replaced by AI sync.'
              : 'Protected: you chose to keep this version.'}
          </Text>
        )}

        {sections.map((sec, i) => (
          <View key={`${i}-${sec.heading ?? 'intro'}`}>
            {sec.heading !== null && (
              <>
                <MarkdownView>{`## ${sec.heading}`}</MarkdownView>
                <View style={styles.askRow}>
                  <StudyLink
                    label="Study with any AI"
                    count={counts[sec.heading] ?? 0}
                    onPress={() =>
                      setStudy({
                        section: sec.heading ?? '',
                        title: sec.heading ?? lesson.title,
                        text: `## ${sec.heading}\n${sec.content}`,
                      })
                    }
                  />
                  <TextLink
                    label="Ask in app"
                    accessibilityLabel={`Ask the AI about the section ${sec.heading}`}
                    onPress={() =>
                      navigation.navigate('Chat', {
                        lessonId: lesson.id,
                        mode: 'discuss',
                        section: sec.heading ?? undefined,
                      })
                    }
                  />
                </View>
              </>
            )}
            {sec.content ? <MarkdownView>{sec.content}</MarkdownView> : null}
          </View>
        ))}

        {lesson.problems.length > 0 && (
          <View style={styles.problems}>
            <Text style={common.h2}>Problems</Text>
            <Text style={common.muted}>
              Tap the status to change it. Solve on LeetCode, then explain your
              approach here.
            </Text>
            {lesson.problems.map(slug => {
              const p = getProblem(slug);
              if (!p) {
                return null;
              }
              const s = problemStatuses[slug] ?? 'todo';
              return (
                <View key={slug} style={[common.card, styles.problem]}>
                  <Pressable
                    style={styles.problemTitle}
                    accessibilityRole="link"
                    accessibilityLabel={`Open ${p.title} on LeetCode`}
                    onPress={() => Linking.openURL(leetcodeUrl(slug))}>
                    <Text style={common.body}>{p.title}</Text>
                    <Text
                      style={[
                        styles.small,
                        {color: difficultyColor[p.difficulty]},
                      ]}>
                      {p.difficulty}
                      {p.premium ? ' · Premium' : ''} · open on LeetCode
                    </Text>
                  </Pressable>
                  <View style={styles.problemActions}>
                    <ProblemStatusButton
                      status={s}
                      title={p.title}
                      onPress={() => {
                        setProblemStatus(slug, nextProblemStatus(s));
                        emitChange();
                      }}
                    />
                    <TextLink
                      label="Any AI"
                      accessibilityLabel={`Practise ${p.title} with any AI`}
                      onPress={() =>
                        setStudy({
                          section: `Problem: ${p.title}`,
                          title: p.title,
                          text: '',
                          problemSlug: slug,
                        })
                      }
                    />
                    <TextLink
                      label="Explain approach"
                      accessibilityLabel={`Explain your approach to ${p.title}`}
                      onPress={() =>
                        navigation.navigate('Chat', {
                          lessonId: lesson.id,
                          mode: 'critique',
                          problemSlug: slug,
                        })
                      }
                    />
                  </View>
                </View>
              );
            })}
          </View>
        )}

        <View style={styles.actions}>
          <Button
            title={done ? 'Marked done (tap to undo)' : 'Mark lesson done'}
            kind={done ? 'secondary' : 'primary'}
            onPress={() => {
              setLessonStatus(lesson.id, done ? 'in_progress' : 'done');
              emitChange();
            }}
          />
          <Button
            title="Discuss this lesson with AI"
            kind="secondary"
            onPress={() =>
              navigation.navigate('Chat', {
                lessonId: lesson.id,
                mode: 'discuss',
              })
            }
          />
          <Button
            title={
              settled
                ? 'Kept as settled (tap to allow AI updates)'
                : 'Keep this version (settled)'
            }
            kind="secondary"
            onPress={() => {
              setSettled(lesson.id, !settled);
              emitChange();
            }}
          />
        </View>
      </Animated.ScrollView>
      {study && (
        <StudySheet
          visible
          onClose={() => setStudy(null)}
          title={study.problemSlug ? `Practise: ${study.title}` : study.title}
          prompt={studyPrompt}
          lessonId={lesson.id}
          section={study.section}
          notes={studyNotes}
        />
      )}
    </View>
  );
}

/** Thin bar under the header showing how far through the lesson you are. */
function ReadingBar({
  progress,
}: {
  progress: Animated.AnimatedInterpolation<number>;
}) {
  const [w, setW] = useState(0);
  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [-w, 0],
    extrapolate: 'clamp',
  });
  return (
    <View
      style={styles.readTrack}
      onLayout={e => setW(e.nativeEvent.layout.width)}>
      <Animated.View
        style={[
          styles.readFill,
          {backgroundColor: colors.accent, transform: [{translateX}]},
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  readTrack: {height: 3, backgroundColor: colors.cardAlt, overflow: 'hidden'},
  readFill: {...StyleSheet.absoluteFillObject},
  pad: {padding: 16, paddingBottom: 48},
  title: {marginBottom: 8},
  headerLinkBox: {minHeight: 48, minWidth: 48, justifyContent: 'center'},
  headerLink: {color: colors.accent, fontSize: 16, fontWeight: '600'},
  problems: {marginTop: 24, gap: 10},
  problem: {gap: 10},
  problemTitle: {gap: 2},
  problemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    columnGap: 12,
  },
  small: {fontSize: 13, fontWeight: '500'},
  actions: {marginTop: 28, gap: 10},
  badge: {gap: 8, marginBottom: 8, borderColor: colors.warn},
  badgeTitle: {color: colors.warn, fontWeight: '600', fontSize: 14},
  protected: {marginBottom: 8},
  askRow: {flexDirection: 'row', marginTop: -4, gap: 16, flexWrap: 'wrap'},
  study: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 48,
  },
  studyText: {color: colors.accent, fontSize: 13, fontWeight: '700'},
  countPill: {
    backgroundColor: colors.cardAlt,
    borderRadius: 10,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  countText: {color: colors.muted, fontSize: 11, fontWeight: '700'},
});
