import NetInfo from '@react-native-community/netinfo';
import React from 'react';
import {
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import Markdown, {
  type ASTNode,
  type RenderRules,
} from 'react-native-markdown-display';
import {copyText} from '../clipboard';
import {colors, markdownStyles} from '../theme';

const COPY_SLOP = {top: 6, bottom: 6, left: 12, right: 12};

/** Language label from the fence info string ("ts title=x" -> "ts"); "text" when absent. */
const fenceLanguage = (node: ASTNode) => {
  const info = (node as ASTNode & {sourceInfo?: string}).sourceInfo ?? '';
  return info.trim().split(/\s+/)[0] || 'text';
};

/** Code block with a language label and a Copy button; scrolls sideways instead of wrapping. */
function CodeBlock({
  code,
  language,
  textStyle,
}: {
  code: string;
  language: string;
  textStyle: StyleProp<TextStyle>;
}) {
  return (
    <View style={styles.codeBox}>
      <View style={styles.codeHead}>
        <Text style={styles.lang}>{language}</Text>
        <Pressable
          onPress={() => copyText(code, 'Copied')}
          hitSlop={COPY_SLOP}
          style={styles.copy}
          accessibilityRole="button"
          accessibilityLabel={`Copy ${language} code`}>
          <Text style={styles.copyText}>Copy</Text>
        </Pressable>
      </View>
      <ScrollView horizontal contentContainerStyle={styles.codeContent}>
        <Text style={textStyle} selectable>
          {code}
        </Text>
      </ScrollView>
    </View>
  );
}

const rules: RenderRules = {
  fence: node => (
    <CodeBlock
      key={node.key}
      code={node.content.replace(/\n$/, '')}
      language={fenceLanguage(node)}
      textStyle={markdownStyles.fence}
    />
  ),
  code_block: node => (
    <CodeBlock
      key={node.key}
      code={node.content.replace(/\n$/, '')}
      language="text"
      textStyle={markdownStyles.code_block}
    />
  ),
  table: (node, children) => (
    <ScrollView key={node.key} horizontal>
      <View style={styles.table}>{children}</View>
    </ScrollView>
  ),
};

const onLinkPress = (url: string) => {
  NetInfo.fetch()
    .then(state => {
      if (!state.isConnected && Platform.OS === 'android') {
        ToastAndroid.show('Needs network', ToastAndroid.SHORT);
      }
    })
    .catch(() => {});
  Linking.openURL(url).catch(() => {});
  return false;
};

export function MarkdownView({children}: {children: string}) {
  return (
    <Markdown style={markdownStyles} rules={rules} onLinkPress={onLinkPress}>
      {children}
    </Markdown>
  );
}

const styles = StyleSheet.create({
  codeBox: {
    backgroundColor: colors.code,
    borderRadius: 8,
    marginVertical: 8,
    overflow: 'hidden',
  },
  codeHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  lang: {color: colors.muted, fontSize: 12, fontWeight: '600'},
  copy: {
    minHeight: 36,
    minWidth: 48,
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  copyText: {color: colors.accent, fontSize: 13, fontWeight: '700'},
  codeContent: {minWidth: '100%'},
  table: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: 4,
    marginVertical: 8,
  },
});
