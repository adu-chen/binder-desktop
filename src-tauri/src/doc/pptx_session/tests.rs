//! PPTX session unit tests (moved verbatim).
use super::*;


    #[test]
    fn blank_deck_supports_projection_edit_geometry_shapes_slides_and_undo_redo() {
        let mut session = Session::create_blank().expect("blank pptx");
        let proj = session.project().expect("project");
        assert_eq!(proj.slide_width_emu, 12_192_000);
        assert_eq!(proj.slides.len(), 1);
        assert_eq!(proj.slides[0].objects.len(), 2);

        let title_ref = proj.slides[0].objects[0].ref_id.clone();
        assert_eq!(title_ref.kind, "title");

        let outcome = session
            .apply_ops(
                0,
                &[
                    PptxOp::SetText {
                        target: title_ref.clone(),
                        expected_text: Some("演示文稿标题".into()),
                        new_text: "季度产品复盘 & 路线图".into(),
                    },
                    PptxOp::SetGeometry {
                        target: title_ref.clone(),
                        x: 1_100_000,
                        y: 1_900_000,
                        cx: 9_800_000,
                        cy: 1_400_000,
                        rot: Some(0),
                    },
                    PptxOp::InsertTextbox {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        x: 914_400,
                        y: 4_500_000,
                        cx: 4_000_000,
                        cy: 600_000,
                        text: "新增说明文字".into(),
                        text_direction: None,
                    },
                    PptxOp::InsertShape {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        preset: "roundRect".into(),
                        x: 5_500_000,
                        y: 4_500_000,
                        cx: 2_200_000,
                        cy: 700_000,
                        text: Some("关键指标".into()),
                        fill_hex: Some("#2563EB".into()),
                        stroke_hex: None,
                    },
                ],
            )
            .expect("apply batch");
        assert_eq!(outcome.revision, 1);
        assert_eq!(outcome.undo_depth, 1);

        let proj1 = session.project().expect("project after edit");
        assert_eq!(proj1.slides[0].objects.len(), 4);
        assert_eq!(
            proj1.slides[0].objects[0].text.as_deref(),
            Some("季度产品复盘 & 路线图")
        );
        assert_eq!(proj1.slides[0].objects[0].x, 1_100_000);

        // Add, duplicate, reorder, and delete slide
        session
            .apply_ops(
                1,
                &[
                    PptxOp::AddSlide {
                        insert_after_slide_part: Some("ppt/slides/slide1.xml".into()),
                    },
                    PptxOp::DuplicateSlide {
                        slide_part: "ppt/slides/slide1.xml".into(),
                    },
                ],
            )
            .expect("add and dup slide");
        let proj2 = session.project().expect("project 3 slides");
        assert_eq!(proj2.slides.len(), 3);

        let reordered: Vec<String> = proj2
            .slides
            .iter()
            .rev()
            .map(|s| s.slide_part.clone())
            .collect();
        session
            .apply_ops(
                2,
                &[PptxOp::ReorderSlides {
                    ordered_slide_parts: reordered.clone(),
                }],
            )
            .expect("reorder");
        assert_eq!(
            session.project().unwrap().slides[0].slide_part,
            reordered[0]
        );

        // Undo & redo
        session.undo().expect("undo reorder");
        assert_eq!(
            session.project().unwrap().slides[0].slide_part,
            "ppt/slides/slide1.xml"
        );
        session.redo().expect("redo reorder");
        assert_eq!(
            session.project().unwrap().slides[0].slide_part,
            reordered[0]
        );

        // Save snapshot and re-open cleanly
        let (_, bytes) = session.save_snapshot().expect("save");
        let reopened = Session::open(bytes).expect("reopen");
        assert_eq!(reopened.project().expect("reopen project").slides.len(), 3);
    }

    #[test]
    fn text_style_and_insert_picture_roundtrip() {
        let mut session = Session::create_blank().expect("blank");
        let proj = session.project().expect("proj");
        let title_ref = proj.slides[0].objects[0].ref_id.clone();

        // Minimal 1x1 PNG header bytes for package/rels/content-types verification
        let png_bytes = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0];
        let outcome = session
            .apply_ops(
                0,
                &[
                    PptxOp::SetTextStyle {
                        target: title_ref,
                        font_size_pt: Some(36.0),
                        font_family: Some("Microsoft YaHei".into()),
                        color_hex: Some("#DC2626".into()),
                        bold: Some(true),
                        italic: Some(true),
                        underline: Some(true),
                        strikethrough: Some(false),
                        align: Some("ctr".into()),
                        bullet: Some("bullet".into()),
                        line_spacing: Some(1.5),
                        vertical_align: Some("ctr".into()),
                        text_direction: None,
                    },
                    PptxOp::InsertPicture {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        media_ext: "png".into(),
                        image_bytes: png_bytes.clone(),
                        x: 914_400,
                        y: 914_400,
                        cx: 1_828_800,
                        cy: 1_828_800,
                    },
                ],
            )
            .expect("apply style and picture");
        assert_eq!(outcome.revision, 1);

        let (_, bytes) = session.save_snapshot().expect("snapshot");
        let reopened = Session::open(bytes).expect("reopen");
        let p2 = reopened.project().expect("proj2");
        assert!(p2.slides[0]
            .objects
            .iter()
            .any(|o| o.ref_id.kind == "picture"));
        assert_eq!(
            reopened.live.read("ppt/media/image1.png").unwrap().as_ref(),
            png_bytes.as_slice()
        );
    }

    #[test]
    fn replace_text_run_preserves_adjacent_runs_and_fields() {
        let mut session = Session::create_blank().expect("blank");
        // Inject a multi-run paragraph with distinct color + <a:fld> slideNum field into slide1
        let orig_xml = String::from_utf8(
            session
                .live
                .read("ppt/slides/slide1.xml")
                .unwrap()
                .to_vec(),
        )
        .unwrap();
        let multi_run = orig_xml.replace(
            "<a:p><a:r><a:rPr lang=\"zh-CN\" sz=\"4400\" b=\"1\"/><a:t>演示文稿标题</a:t></a:r></a:p>",
            "<a:p><a:r><a:rPr lang=\"zh-CN\" sz=\"4400\" b=\"1\"/><a:t>前半段</a:t></a:r><a:r><a:rPr lang=\"zh-CN\" sz=\"2400\"><a:solidFill><a:srgbClr val=\"DC2626\"/></a:solidFill></a:rPr><a:t>高亮后半段</a:t></a:r><a:fld id=\"{1234}\" type=\"slidenum\"><a:t>1</a:t></a:fld></a:p>",
        );
        session
            .live
            .set("ppt/slides/slide1.xml".into(), multi_run.into_bytes())
            .unwrap();

        let proj = session.project().unwrap();
        let title_ref = proj.slides[0].objects[0].ref_id.clone();

        session
            .apply_ops(
                0,
                &[PptxOp::ReplaceTextRun {
                    target: title_ref,
                    paragraph_index: 0,
                    run_index: 0,
                    expected_text: Some("前半段".into()),
                    new_text: "外科局部更新".into(),
                }],
            )
            .expect("replace run 0");

        let patched = String::from_utf8(
            session
                .live
                .read("ppt/slides/slide1.xml")
                .unwrap()
                .to_vec(),
        )
        .unwrap();
        assert!(patched.contains("<a:t>外科局部更新</a:t>"));
        // Adjacent styled run and <a:fld> must remain untouched byte-for-byte
        assert!(patched.contains("val=\"DC2626\""));
        assert!(patched.contains("<a:t>高亮后半段</a:t>"));
        assert!(patched.contains("<a:fld id=\"{1234}\" type=\"slidenum\"><a:t>1</a:t></a:fld>"));
    }

    #[test]
    fn failed_batch_is_atomic_and_preserves_revision() {
        let mut session = Session::create_blank().expect("blank");
        let proj = session.project().expect("project");
        let title_ref = proj.slides[0].objects[0].ref_id.clone();

        let err = session.apply_ops(
            0,
            &[
                PptxOp::SetText {
                    target: title_ref.clone(),
                    expected_text: Some("演示文稿标题".into()),
                    new_text: "应当回滚".into(),
                },
                PptxOp::SetText {
                    target: title_ref,
                    expected_text: Some("错误的旧值".into()),
                    new_text: "不会生效".into(),
                },
            ],
        );
        assert!(err.is_err());
        assert_eq!(session.revision(), 0);
        assert_eq!(
            session.project().unwrap().slides[0].objects[0]
                .text
                .as_deref(),
            Some("演示文稿标题")
        );
    }

    #[test]
    fn w6_nested_group_affine_projection_and_inverse_geometry() {
        let mut session = Session::create_blank().expect("blank");
        let slide1 = String::from_utf8(session.live.read("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
        let grp_xml = concat!(
            r#"<p:grpSp>"#,
            r#"<p:nvGrpSpPr><p:cNvPr id="50" name="Group 50"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>"#,
            r#"<p:grpSpPr><a:xfrm><a:off x="1000000" y="500000"/><a:ext cx="4000000" cy="2000000"/><a:chOff x="200000" y="100000"/><a:chExt cx="2000000" cy="1000000"/></a:xfrm></p:grpSpPr>"#,
            r#"<p:sp><p:nvSpPr><p:cNvPr id="51" name="Grouped Box"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>"#,
            r#"<p:spPr><a:xfrm><a:off x="400000" y="300000"/><a:ext cx="500000" cy="250000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>"#,
            r#"<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>编组内文本</a:t></a:r></a:p></p:txBody></p:sp>"#,
            r#"</p:grpSp></p:spTree>"#
        );
        let replaced = slide1.replace("</p:spTree>", grp_xml);
        session
            .live
            .set("ppt/slides/slide1.xml".to_owned(), replaced.into_bytes())
            .unwrap();

        let proj = session.project().unwrap();
        let grouped = proj.slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.shape_id == "51")
            .expect("grouped shape");
        // Scale is 2x in both axes:
        // x = 1_000_000 + (400_000 - 200_000) * 2 = 1_400_000
        // y = 500_000 + (300_000 - 100_000) * 2 = 900_000
        assert_eq!((grouped.x, grouped.y, grouped.cx, grouped.cy), (1400000, 900000, 1000000, 500000));

        // Now set geometry in slide-space EMU and verify inverse transform maps cleanly back
        session
            .apply_ops(
                0,
                &[PptxOp::SetGeometry {
                    target: grouped.ref_id.clone(),
                    x: 2000000,
                    y: 1100000,
                    cx: 1200000,
                    cy: 600000,
                    rot: None,
                }],
            )
            .unwrap();
        let proj2 = session.project().unwrap();
        let grouped2 = proj2.slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.shape_id == "51")
            .unwrap();
        assert_eq!(
            (grouped2.x, grouped2.y, grouped2.cx, grouped2.cy),
            (2000000, 1100000, 1200000, 600000)
        );
    }

    #[test]
    fn w6_picture_crop_and_z_order_roundtrip() {
        let mut session = Session::create_blank().expect("blank");
        let tiny_png: Vec<u8> = vec![
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48,
            0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00,
            0x00, 0x90, 0x77, 0x53, 0xDE,
        ];
        session
            .apply_ops(
                0,
                &[
                    PptxOp::InsertShape {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        preset: "rect".into(),
                        x: 1000000,
                        y: 1000000,
                        cx: 1500000,
                        cy: 1000000,
                        text: Some("底层形状".into()),
                        fill_hex: Some("#2563EB".into()),
                        stroke_hex: None,
                    },
                    PptxOp::InsertPicture {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        media_ext: "png".into(),
                        image_bytes: tiny_png,
                        x: 2000000,
                        y: 1500000,
                        cx: 2000000,
                        cy: 1500000,
                    },
                ],
            )
            .unwrap();
        let proj = session.project().unwrap();
        let title_ref = proj.slides[0].objects[0].ref_id.clone();
        let pic_ref = proj.slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.kind == "picture")
            .unwrap()
            .ref_id
            .clone();

        session
            .apply_ops(
                1,
                &[
                    PptxOp::SetPictureCrop {
                        target: pic_ref.clone(),
                        left_pct: 10.0,
                        top_pct: 5.0,
                        right_pct: 15.0,
                        bottom_pct: 20.0,
                    },
                    PptxOp::ReorderObject {
                        target: title_ref.clone(),
                        action: "front".into(),
                    },
                ],
            )
            .unwrap();

        let proj2 = session.project().unwrap();
        assert_eq!(
            proj2.slides[0].objects.last().unwrap().ref_id.shape_id,
            title_ref.shape_id
        );
        let xml = String::from_utf8(session.live.read("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
        assert!(xml.contains(r#"<a:srcRect l="10000" t="5000" r="15000" b="20000"/>"#));
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "validator errors: {:?}", val.errors);
    }

    #[test]
    fn w6_cross_deck_slide_import_copies_media_and_passes_validator() {
        let mut src = Session::create_blank().expect("src blank");
        let tiny_png: Vec<u8> = vec![
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48,
            0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00,
            0x00, 0x90, 0x77, 0x53, 0xDE,
        ];
        let src_title = src.project().unwrap().slides[0].objects[0].ref_id.clone();
        src.apply_ops(
            0,
            &[
                PptxOp::SetText {
                    target: src_title,
                    expected_text: None,
                    new_text: "来自源文稿的页面".into(),
                },
                PptxOp::InsertPicture {
                    slide_part: "ppt/slides/slide1.xml".into(),
                    media_ext: "png".into(),
                    image_bytes: tiny_png,
                    x: 1000000,
                    y: 2000000,
                    cx: 2000000,
                    cy: 1500000,
                },
            ],
        )
        .unwrap();
        let (_, src_bytes) = src.save_snapshot().unwrap();

        let mut dst = Session::create_blank().expect("dst blank");
        dst.apply_ops(
            0,
            &[PptxOp::ImportSlideFromBytes {
                source_pptx_bytes: src_bytes,
                source_slide_index: 0,
                insert_after_slide_part: Some("ppt/slides/slide1.xml".into()),
            }],
        )
        .unwrap();

        let proj = dst.project().unwrap();
        assert_eq!(proj.slides.len(), 2);
        assert!(proj.slides[1]
            .objects
            .iter()
            .any(|o| o.text.as_deref() == Some("来自源文稿的页面")));
        assert!(proj.slides[1]
            .objects
            .iter()
            .any(|o| o.ref_id.kind == "picture"));
        let (_, saved) = dst.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "imported deck validator errors: {:?}", val.errors);
    }

    #[test]
    fn w7_table_add_and_delete_row_roundtrip() {
        let mut session = Session::create_blank().expect("blank");
        let slide1 = String::from_utf8(session.live.read("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
        let tbl_xml = concat!(
            r#"<p:graphicFrame>"#,
            r#"<p:nvGraphicFramePr><p:cNvPr id="70" name="Table 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>"#,
            r#"<p:xfrm><a:off x="914400" y="1828800"/><a:ext cx="6000000" cy="1200000"/></p:xfrm>"#,
            r#"<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">"#,
            r#"<a:tbl><a:tblPr/><a:tblGrid><a:gridCol w="3000000"/><a:gridCol w="3000000"/></a:tblGrid>"#,
            r#"<a:tr h="370840"><a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>项目</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc><a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>金额</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc></a:tr>"#,
            r#"</a:tbl></a:graphicData></a:graphic></p:graphicFrame></p:spTree>"#
        );
        session
            .live
            .set(
                "ppt/slides/slide1.xml".to_owned(),
                slide1.replace("</p:spTree>", tbl_xml).into_bytes(),
            )
            .unwrap();
        let tbl_ref = session
            .project()
            .unwrap()
            .slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.shape_id == "70")
            .unwrap()
            .ref_id
            .clone();

        session
            .apply_ops(
                0,
                &[
                    PptxOp::AddTableRow {
                        target: tbl_ref.clone(),
                        insert_after_row: Some(0),
                        cells: vec!["云服务".into(), "120万".into()],
                    },
                    PptxOp::AddTableRow {
                        target: tbl_ref.clone(),
                        insert_after_row: None,
                        cells: vec!["待删除行".into(), "0".into()],
                    },
                    PptxOp::DeleteTableRow {
                        target: tbl_ref,
                        row: 2,
                    },
                ],
            )
            .unwrap();

        let xml = String::from_utf8(session.live.read("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
        assert!(xml.contains("<a:t>云服务</a:t>"));
        assert!(xml.contains("<a:t>120万</a:t>"));
        assert!(!xml.contains("待删除行"));
        let (_, saved) = session.save_snapshot().unwrap();
        assert!(crate::doc::pptx_validator::validate_pptx_bytes(&saved).ok);
    }

    #[test]
    fn w7_slide_background_theme_color_and_transition_roundtrip() {
        let mut session = Session::create_blank().expect("blank");
        session
            .apply_ops(
                0,
                &[
                    PptxOp::SetSlideBackground {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        color_hex: Some("#0f172a".into()),
                    },
                    PptxOp::SetThemeAccentColor {
                        slot: "accent1".into(),
                        color_hex: "#10b981".into(),
                    },
                    PptxOp::SetSlideTransition {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        effect: "fade".into(),
                        speed: Some("fast".into()),
                    },
                ],
            )
            .unwrap();

        let slide_xml = String::from_utf8(session.live.read("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
        assert!(slide_xml.contains(r#"<p:bg><p:bgPr><a:solidFill><a:srgbClr val="0F172A"/>"#));
        assert!(slide_xml.contains(r#"<p:transition spd="fast"><p:fade/></p:transition>"#));
        let theme_xml = String::from_utf8(session.live.read("ppt/theme/theme1.xml").unwrap().to_vec()).unwrap();
        assert!(theme_xml.contains(r#"<a:accent1><a:srgbClr val="10B981"/></a:accent1>"#));

        // Update transition to wipe, then clear background & transition
        session
            .apply_ops(
                1,
                &[
                    PptxOp::SetSlideTransition {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        effect: "wipe".into(),
                        speed: Some("med".into()),
                    },
                    PptxOp::SetSlideBackground {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        color_hex: None,
                    },
                ],
            )
            .unwrap();
        let slide_xml2 = String::from_utf8(session.live.read("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
        assert!(!slide_xml2.contains("<p:bg>"));
        assert!(slide_xml2.contains(r#"<p:transition spd="med"><p:wipe dir="l"/></p:transition>"#));

        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "W7 validator errors: {:?}", val.errors);
    }

    #[test]
    fn w8_generate_outline_slides_and_uniform_deck_style_roundtrip() {
        let mut session = Session::create_blank().expect("blank");
        session
            .apply_ops(
                0,
                &[PptxOp::GenerateOutlineSlides {
                    slides: vec![
                        OutlineSlideSpec {
                            title: "一、季度经营概览".into(),
                            bullets: vec!["营收同比增长 28%".into(), "毛利率提升 3.2pp".into()],
                            background_hex: Some("#ffffff".into()),
                        },
                        OutlineSlideSpec {
                            title: "二、核心产品进展".into(),
                            bullets: vec!["Binder PPTX 引擎落地".into(), "AgentEdit 单卡审阅闭环".into()],
                            background_hex: None,
                        },
                        OutlineSlideSpec {
                            title: "三、下季度规划".into(),
                            bullets: vec!["企业级客户试点".into()],
                            background_hex: None,
                        },
                    ],
                    insert_after_slide_part: Some("ppt/slides/slide1.xml".into()),
                }],
            )
            .unwrap();
        assert_eq!(session.project().unwrap().slides.len(), 4);

        session
            .apply_ops(
                1,
                &[PptxOp::ApplyDeckUniformStyle {
                    title_font_size_pt: Some(36.0),
                    body_font_size_pt: Some(16.0),
                    title_color_hex: Some("#1E3A8A".into()),
                    body_color_hex: Some("#334155".into()),
                    background_hex: Some("#F8FAFC".into()),
                    transition_effect: Some("fade".into()),
                }],
            )
            .unwrap();

        let proj = session.project().unwrap();
        assert_eq!(proj.slides.len(), 4);
        assert_eq!(proj.slides[1].title, "一、季度经营概览");
        assert_eq!(proj.slides[2].title, "二、核心产品进展");
        assert_eq!(proj.slides[3].title, "三、下季度规划");
        for idx in 1..=4 {
            let xml = String::from_utf8(
                session
                    .live
                    .read(&format!("ppt/slides/slide{idx}.xml"))
                    .unwrap()
                    .to_vec(),
            )
            .unwrap();
            assert!(xml.contains(r#"<a:srgbClr val="F8FAFC"/>"#));
            assert!(xml.contains(r#"<p:transition spd="med"><p:fade/></p:transition>"#));
            assert!(xml.contains(r#"sz="3600""#));
        }

        // Undo uniform style + undo outline returns cleanly to 1 slide; redo restores all 4
        session.undo().unwrap();
        session.undo().unwrap();
        assert_eq!(session.project().unwrap().slides.len(), 1);
        session.redo().unwrap();
        session.redo().unwrap();
        assert_eq!(session.project().unwrap().slides.len(), 4);

        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "W8 outline+uniform validator errors: {:?}", val.errors);
    }

    #[test]
    fn p0_insert_table_and_set_shape_style_roundtrip() {
        let mut session = Session::create_blank().expect("blank");
        session
            .apply_ops(
                0,
                &[
                    PptxOp::InsertTable {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        rows: 3,
                        cols: 4,
                        x: 500_000,
                        y: 1_200_000,
                        cx: 7_200_000,
                        cy: 2_400_000,
                    },
                    PptxOp::InsertShape {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        preset: "roundRect".into(),
                        x: 500_000,
                        y: 3_800_000,
                        cx: 2_500_000,
                        cy: 800_000,
                        text: Some("高亮卡片".into()),
                        fill_hex: Some("#3B82F6".into()),
                        stroke_hex: None,
                    },
                ],
            )
            .unwrap();

        let proj = session.project().unwrap();
        let table_obj = proj.slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.kind == "table")
            .expect("inserted table projected");
        let shape_obj = proj.slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.kind == "shape")
            .expect("inserted shape projected");

        session
            .apply_ops(
                1,
                &[
                    PptxOp::SetTableCell {
                        target: table_obj.ref_id.clone(),
                        row: 1,
                        col: 2,
                        expected_text: Some(String::new()),
                        new_text: "¥128万".into(),
                    },
                    PptxOp::SetShapeStyle {
                        target: shape_obj.ref_id.clone(),
                        fill_hex: Some("#10B981".into()),
                        no_fill: None,
                        stroke_hex: Some("#047857".into()),
                        stroke_width_pt: Some(2.0),
                    },
                ],
            )
            .unwrap();

        let xml = String::from_utf8(
            session.live.read("ppt/slides/slide1.xml").unwrap().to_vec(),
        )
        .unwrap();
        assert!(xml.contains("¥128万"));
        assert!(xml.contains(r#"<a:srgbClr val="10B981"/>"#));
        assert!(xml.contains(r#"w="25400""#));
        assert!(xml.contains(r#"<a:srgbClr val="047857"/>"#));

        // Switch shape to no_fill + no stroke
        session
            .apply_ops(
                2,
                &[PptxOp::SetShapeStyle {
                    target: shape_obj.ref_id.clone(),
                    fill_hex: None,
                    no_fill: Some(true),
                    stroke_hex: Some("none".into()),
                    stroke_width_pt: None,
                }],
            )
            .unwrap();
        let xml2 = String::from_utf8(
            session.live.read("ppt/slides/slide1.xml").unwrap().to_vec(),
        )
        .unwrap();
        assert!(xml2.contains("<a:noFill/>"));
        assert!(xml2.contains("<a:ln><a:noFill/></a:ln>"));

        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "P0 table/shape style validator errors: {:?}", val.errors);
    }

    #[test]
    fn pptx_phase2_text_style_shapes_and_slide_size_pass_validator() {
        let mut session = Session::create_blank().expect("blank");
        let title_ref = session.project().unwrap().slides[0].objects[0].ref_id.clone();

        session
            .apply_ops(
                0,
                &[
                    PptxOp::SetTextStyle {
                        target: title_ref,
                        font_size_pt: Some(24.0),
                        font_family: Some("Microsoft YaHei".into()),
                        color_hex: Some("#0F172A".into()),
                        bold: Some(true),
                        italic: Some(false),
                        underline: Some(true),
                        strikethrough: Some(true),
                        align: Some("l".into()),
                        bullet: Some("number".into()),
                        line_spacing: Some(1.5),
                        vertical_align: Some("ctr".into()),
                        text_direction: None,
                    },
                    PptxOp::InsertShape {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        preset: "star5".into(),
                        x: 1_000_000,
                        y: 1_000_000,
                        cx: 1_500_000,
                        cy: 1_500_000,
                        text: Some("五角星".into()),
                        fill_hex: Some("#D97706".into()),
                        stroke_hex: None,
                    },
                    PptxOp::SetSlideSize {
                        width_emu: 9_144_000,
                        height_emu: 6_858_000,
                    },
                ],
            )
            .unwrap();

        let s1 = String::from_utf8(
            session.live.read("ppt/slides/slide1.xml").unwrap().to_vec(),
        )
        .unwrap();
        assert!(s1.contains(r#"typeface="Microsoft YaHei""#));
        assert!(s1.contains(r#"u="sng""#));
        assert!(s1.contains(r#"strike="sngStrike""#));
        assert!(s1.contains(r#"<a:buAutoNum type="arabicPeriod"/>"#));
        assert!(s1.contains(r#"<a:spcPct val="150000"/>"#));
        assert!(s1.contains(r#"anchor="ctr""#));
        assert!(s1.contains(r#"prst="star5""#));

        let pres = String::from_utf8(
            session.live.read("ppt/presentation.xml").unwrap().to_vec(),
        )
        .unwrap();
        assert!(pres.contains(r#"cx="9144000""#));
        assert!(pres.contains(r#"type="screen4x3""#));

        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "Phase 2 validator errors: {:?}", val.errors);
    }

    #[test]
    fn pptx_phase3_table_cols_replace_pic_hidden_and_animation_pass_validator() {
        let mut session = Session::create_blank().expect("blank");
        let tiny_png: Vec<u8> = vec![
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48,
            0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00,
            0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41, 0x54, 0x78,
            0x9C, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00,
            0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
        ];
        session
            .apply_ops(
                0,
                &[
                    PptxOp::InsertTable {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        rows: 2,
                        cols: 2,
                        x: 500_000,
                        y: 1_200_000,
                        cx: 4_000_000,
                        cy: 1_500_000,
                    },
                    PptxOp::InsertPicture {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        media_ext: "png".into(),
                        image_bytes: tiny_png.clone(),
                        x: 5_000_000,
                        y: 1_200_000,
                        cx: 2_000_000,
                        cy: 1_500_000,
                    },
                ],
            )
            .unwrap();

        let objs = &session.project().unwrap().slides[0].objects;
        let tbl_ref = objs
            .iter()
            .find(|o| o.ref_id.kind == "table")
            .unwrap()
            .ref_id
            .clone();
        let pic_ref = objs
            .iter()
            .find(|o| o.ref_id.kind == "picture")
            .unwrap()
            .ref_id
            .clone();

        session
            .apply_ops(
                1,
                &[
                    PptxOp::AddTableCol {
                        target: tbl_ref.clone(),
                        width_emu: Some(1_800_000),
                    },
                    PptxOp::SetTableStyleFlags {
                        target: tbl_ref.clone(),
                        first_row: Some(true),
                        band_row: Some(true),
                    },
                    PptxOp::DeleteTableCol {
                        target: tbl_ref,
                        col: 0,
                    },
                    PptxOp::ReplacePicture {
                        target: pic_ref.clone(),
                        media_ext: "png".into(),
                        image_bytes: tiny_png,
                    },
                    PptxOp::SetObjectAnimation {
                        target: pic_ref,
                        effect: "fade".into(),
                    },
                    PptxOp::SetSlideHidden {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        hidden: true,
                    },
                ],
            )
            .unwrap();

        let s1 = String::from_utf8(
            session.live.read("ppt/slides/slide1.xml").unwrap().to_vec(),
        )
        .unwrap();
        assert!(s1.contains(r#"firstRow="1""#));
        assert!(s1.contains(r#"bandRow="1""#));
        assert!(s1.contains(r#"show="0""#));
        assert!(s1.contains(r#"presetID="10""#));
        assert!(s1.contains("<p:timing>"));

        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "Phase 3 validator errors: {:?}", val.errors);
    }

    // covers: BR-DOC-DATA-002, BR-ED-DATA-003, BR-DE-DATA-001
    #[test]
    fn vertical_and_multi_angle_textbox_insert_and_direction_switch_roundtrip() {
        let mut session = Session::create_blank().expect("blank");
        session
            .apply_ops(
                0,
                &[PptxOp::InsertTextbox {
                    slide_part: "ppt/slides/slide1.xml".into(),
                    x: 914_400,
                    y: 914_400,
                    cx: 914_400,
                    cy: 4_114_800,
                    text: "竖排文本框".into(),
                    text_direction: Some("eaVert".into()),
                }],
            )
            .expect("insert vertical textbox");

        let proj1 = session.project().expect("proj1");
        let tb = proj1.slides[0]
            .objects
            .iter()
            .find(|o| o.text.as_deref() == Some("竖排文本框"))
            .expect("inserted vertical textbox projected");
        assert_eq!(tb.text_direction.as_deref(), Some("eaVert"));

        let s1 = String::from_utf8(
            session.live.read("ppt/slides/slide1.xml").unwrap().to_vec(),
        )
        .unwrap();
        assert!(s1.contains(r#"vert="eaVert""#));

        // 切换为旋转 270°（vert270），再切回横排（horz 移除 vert 属性）
        let tb_ref = tb.ref_id.clone();
        session
            .apply_ops(
                1,
                &[PptxOp::SetTextStyle {
                    target: tb_ref.clone(),
                    font_size_pt: None,
                    font_family: None,
                    color_hex: None,
                    bold: None,
                    italic: None,
                    underline: None,
                    strikethrough: None,
                    align: None,
                    bullet: None,
                    line_spacing: None,
                    vertical_align: None,
                    text_direction: Some("vert270".into()),
                }],
            )
            .expect("switch to vert270");
        let proj2 = session.project().expect("proj2");
        let tb2 = proj2.slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.shape_id == tb_ref.shape_id)
            .unwrap();
        assert_eq!(tb2.text_direction.as_deref(), Some("vert270"));

        session
            .apply_ops(
                2,
                &[PptxOp::SetTextStyle {
                    target: tb_ref.clone(),
                    font_size_pt: None,
                    font_family: None,
                    color_hex: None,
                    bold: None,
                    italic: None,
                    underline: None,
                    strikethrough: None,
                    align: None,
                    bullet: None,
                    line_spacing: None,
                    vertical_align: None,
                    text_direction: Some("horz".into()),
                }],
            )
            .expect("switch back to horz");
        let proj3 = session.project().expect("proj3");
        let tb3 = proj3.slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.shape_id == tb_ref.shape_id)
            .unwrap();
        assert_eq!(tb3.text_direction, None);

        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "vertical textbox validator errors: {:?}", val.errors);
    }
    // ── Batch 1 regression fixtures (ED-PPTX-BATCH1-01) ─────────────────────────

    const SLIDE1: &str = "ppt/slides/slide1.xml";
    const CHART_PART: &str = "ppt/charts/chart1.xml";
    const BOOK_PART: &str = "ppt/embeddings/embedded1.xlsx";
    const NOTES_PART: &str = "ppt/notesSlides/notesSlide1.xml";
    const NOTES_MASTER_PART: &str = "ppt/notesMasters/notesMaster1.xml";

    const DRAWING_NS: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
    const CHART_NS: &str = "http://schemas.openxmlformats.org/drawingml/2006/chart";
    const REL_NS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const PRES_NS: &str = "http://schemas.openxmlformats.org/presentationml/2006/main";

    fn xml_decl() -> &'static str {
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#
    }

    fn notes_master_xml() -> String {
        format!(
            r#"{}{}"#,
            xml_decl(),
            format!(
                r#"<p:notesMaster xmlns:a="{DRAWING_NS}" xmlns:r="{REL_NS}" xmlns:p="{PRES_NS}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:notesMaster>"#
            )
        )
    }

    fn notes_slide_xml(text: &str) -> String {
        format!(
            r#"{}{}"#,
            xml_decl(),
            format!(
                r#"<p:notes xmlns:a="{DRAWING_NS}" xmlns:r="{REL_NS}" xmlns:p="{PRES_NS}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="备注占位符"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>{text}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>"#
            )
        )
    }

    /// Injects a notes master + one notes slide and links it to `slide_part`.
    fn install_notes_slide(session: &mut Session, slide_part: &str) {
        session
            .live
            .set(NOTES_MASTER_PART.into(), notes_master_xml().into_bytes())
            .unwrap();
        ensure_content_type_override(
            &mut session.live,
            NOTES_MASTER_PART,
            "application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml",
        )
        .unwrap();
        session
            .live
            .set(NOTES_PART.into(), notes_slide_xml("原始备注").into_bytes())
            .unwrap();
        ensure_content_type_override(
            &mut session.live,
            NOTES_PART,
            "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml",
        )
        .unwrap();
        let notes_rels = format!(
            r#"{}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{OFFICE_RELS}/notesMaster" Target="../notesMasters/notesMaster1.xml"/></Relationships>"#,
            xml_decl()
        );
        session
            .live
            .set(rels_path_for(NOTES_PART).unwrap(), notes_rels.into_bytes())
            .unwrap();

        let slide_rels_path = rels_path_for(slide_part).unwrap();
        let rels_xml = session.live.read(&slide_rels_path).unwrap();
        let rels_root = parse(&rels_xml).unwrap();
        let rid = next_rel_id(&rels_root);
        let tag = format!(
            r#"<Relationship Id="{rid}" Type="{OFFICE_RELS}/notesSlide" Target="../notesSlides/notesSlide1.xml"/>"#
        );
        let mut out = rels_xml.to_vec();
        out.splice(rels_root.inner_span.end..rels_root.inner_span.end, tag.into_bytes());
        session.live.set(slide_rels_path, out).unwrap();
    }

    fn tiny_png(seed: u8) -> Vec<u8> {
        vec![
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, seed, seed,
        ]
    }

    fn media_count(session: &Session) -> usize {
        session
            .live
            .all_part_names()
            .into_iter()
            .filter(|n| n.starts_with("ppt/media/"))
            .count()
    }

    fn slide_image_rel_count(session: &Session, slide_part: &str) -> usize {
        let rels_path = rels_path_for(slide_part).unwrap();
        let root = parse(&session.live.read(&rels_path).unwrap()).unwrap();
        root.path(&["rel:Relationship"])
            .into_iter()
            .filter(|r| r.attr("Type").ok() == Some(&format!("{OFFICE_RELS}/image")))
            .count()
    }

    fn build_embedded_workbook() -> Vec<u8> {
        use std::io::Write as _;
        let mut out = ZipWriter::new(Cursor::new(Vec::new()));
        let opts = || FileOptions::default().compression_method(CompressionMethod::Deflated);
        out.start_file("[Content_Types].xml", opts()).unwrap();
        out.write_all(
            format!(
                r#"{}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>"#,
                xml_decl()
            )
            .as_bytes(),
        )
        .unwrap();
        out.start_file("_rels/.rels", opts()).unwrap();
        out.write_all(
            format!(
                r#"{}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#,
                xml_decl()
            )
            .as_bytes(),
        )
        .unwrap();
        out.start_file("xl/workbook.xml", opts()).unwrap();
        out.write_all(
            format!(
                r#"{}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="{REL_NS}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>"#,
                xml_decl()
            )
            .as_bytes(),
        )
        .unwrap();
        out.start_file("xl/_rels/workbook.xml.rels", opts()).unwrap();
        out.write_all(
            format!(
                r#"{}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>"#,
                xml_decl()
            )
            .as_bytes(),
        )
        .unwrap();
        out.start_file("xl/worksheets/sheet1.xml", opts()).unwrap();
        out.write_all(
            format!(
                r#"{}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="2"><c r="B2"><v>120</v></c><c r="C2"><v>180</v></c></row><row r="3"><c r="B3"><v>130</v></c><c r="C3"><v>190</v></c></row></sheetData></worksheet>"#,
                xml_decl()
            )
            .as_bytes(),
        )
        .unwrap();
        out.finish().unwrap().into_inner()
    }

    fn chart_series_xml(kind: &str, label: &str, range: &str, v1: i32, v2: i32) -> String {
        format!(
            r#"<c:{kind}><c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:strRef><c:f>Sheet1!$A$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>{label}</c:v></c:pt></c:strCache></c:strRef></c:tx><c:val><c:numRef><c:f>{range}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="2"/><c:pt idx="0"><c:v>{v1}</c:v></c:pt><c:pt idx="1"><c:v>{v2}</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser></c:{kind}>"#
        )
    }

    fn chart_xml(with_external: bool) -> String {
        let line = chart_series_xml("lineChart", "Line", "Sheet1!$B$2:$B$3", 120, 130);
        let bar = chart_series_xml("barChart", "Bar", "Sheet1!$C$2:$C$3", 180, 190);
        let external = if with_external {
            r#"<c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData>"#
        } else {
            ""
        };
        format!(
            r#"{}<c:chartSpace xmlns:c="{CHART_NS}" xmlns:a="{DRAWING_NS}" xmlns:r="{REL_NS}"><c:chart><c:plotArea>{line}{bar}</c:plotArea></c:chart>{external}</c:chartSpace>"#,
            xml_decl()
        )
    }

    /// Adds a combo chart (line series first, bar series second) to `slide_part`.
    fn install_combo_chart(
        session: &mut Session,
        slide_part: &str,
        with_external: bool,
    ) -> SlideObjectRef {
        session
            .live
            .set(CHART_PART.into(), chart_xml(with_external).into_bytes())
            .unwrap();
        ensure_content_type_override(
            &mut session.live,
            CHART_PART,
            "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
        )
        .unwrap();
        let mut chart_rels = format!(
            r#"{}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
            xml_decl()
        );
        if with_external {
            session
                .live
                .set(BOOK_PART.into(), build_embedded_workbook())
                .unwrap();
            ensure_content_type_default(
                &mut session.live,
                "xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
            .unwrap();
            chart_rels.push_str(&format!(
                r#"<Relationship Id="rId1" Type="{OFFICE_RELS}/package" Target="../embeddings/embedded1.xlsx"/>"#
            ));
        }
        chart_rels.push_str("</Relationships>");
        session
            .live
            .set(rels_path_for(CHART_PART).unwrap(), chart_rels.into_bytes())
            .unwrap();

        let slide_rels_path = rels_path_for(slide_part).unwrap();
        let rels_xml = session.live.read(&slide_rels_path).unwrap();
        let rels_root = parse(&rels_xml).unwrap();
        let rid = next_rel_id(&rels_root);
        let mut out = rels_xml.to_vec();
        let tag = format!(
            r#"<Relationship Id="{rid}" Type="{OFFICE_RELS}/chart" Target="../charts/chart1.xml"/>"#
        );
        out.splice(rels_root.inner_span.end..rels_root.inner_span.end, tag.into_bytes());
        session.live.set(slide_rels_path, out).unwrap();

        let mut slide_xml = String::from_utf8(session.live.read(slide_part).unwrap().to_vec()).unwrap();
        if !slide_xml.contains("xmlns:c=") {
            slide_xml = slide_xml.replacen(
                "<p:sld ",
                &format!(r#"<p:sld xmlns:c="{CHART_NS}" "#),
                1,
            );
        }
        let insert_at = slide_xml.rfind("</p:spTree>").expect("spTree close");
        let frame = format!(
            r#"<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="90" name="Chart 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="1000000" y="1000000"/><a:ext cx="4000000" cy="3000000"/></p:xfrm><a:graphic><a:graphicData uri="{CHART_NS}"><c:chart r:id="{rid}"/></a:graphicData></a:graphic></p:graphicFrame>"#
        );
        slide_xml.insert_str(insert_at, &frame);
        session.live.set(slide_part.into(), slide_xml.into_bytes()).unwrap();

        session
            .project()
            .unwrap()
            .slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.kind == "chart")
            .expect("chart object projected")
            .ref_id
            .clone()
    }

    #[test]
    fn set_slide_hidden_patches_attribute_only_and_keeps_namespaces() {
        let mut session = Session::create_blank().expect("blank");
        session
            .apply_ops(
                0,
                &[PptxOp::SetSlideHidden {
                    slide_part: SLIDE1.into(),
                    hidden: true,
                }],
            )
            .expect("hide slide");

        let hidden_xml =
            String::from_utf8(session.live.read(SLIDE1).unwrap().to_vec()).unwrap();
        assert!(
            hidden_xml.contains("xmlns:p="),
            "namespace declarations must survive hide: {hidden_xml}"
        );
        assert!(hidden_xml.contains(r#"show="0""#));
        session.project().expect("projection after hide");
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "hide validator errors: {:?}", val.errors);

        session
            .apply_ops(
                1,
                &[PptxOp::SetSlideHidden {
                    slide_part: SLIDE1.into(),
                    hidden: false,
                }],
            )
            .expect("unhide slide");
        let shown_xml = String::from_utf8(session.live.read(SLIDE1).unwrap().to_vec()).unwrap();
        assert!(shown_xml.contains("xmlns:p="));
        assert!(!shown_xml.contains(r#"show=""#));
        session.project().expect("projection after unhide");
    }

    #[test]
    fn delete_slide_removes_presentation_rel_and_exclusive_notes() {
        let mut session = Session::create_blank().expect("blank");
        let outcome = session
            .apply_ops(0, &[PptxOp::AddSlide { insert_after_slide_part: None }])
            .expect("add slide");
        let new_slide = outcome
            .affected_slide_parts
            .first()
            .expect("new slide part")
            .clone();
        install_notes_slide(&mut session, &new_slide);
        assert!(session.live.has_part(NOTES_PART));

        session
            .apply_ops(
                1,
                &[PptxOp::DeleteSlide {
                    slide_part: new_slide.clone(),
                }],
            )
            .expect("delete slide");

        assert!(!session.live.has_part(&new_slide));
        assert!(
            !session.live.has_part(NOTES_PART),
            "exclusive notes slide must be removed with its slide"
        );
        let pres_rels = String::from_utf8(
            session
                .live
                .read("ppt/_rels/presentation.xml.rels")
                .unwrap()
                .to_vec(),
        )
        .unwrap();
        assert!(
            !pres_rels.contains(&new_slide),
            "presentation relationship must be removed: {pres_rels}"
        );
        let proj = session.project().expect("project after delete");
        assert_eq!(proj.slides.len(), 1);
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "delete validator errors: {:?}", val.errors);
    }

    #[test]
    fn duplicate_slide_isolates_notes_from_source() {
        let mut session = Session::create_blank().expect("blank");
        install_notes_slide(&mut session, SLIDE1);
        let outcome = session
            .apply_ops(
                0,
                &[PptxOp::DuplicateSlide {
                    slide_part: SLIDE1.into(),
                }],
            )
            .expect("duplicate");
        let dup_part = outcome
            .affected_slide_parts
            .first()
            .expect("duplicate part")
            .clone();
        let dup_notes = find_internal_rel(&session.live, &dup_part, "/notesSlide")
            .expect("duplicate owns a notes slide")
            .1;
        assert_ne!(
            dup_notes, NOTES_PART,
            "duplicate must not share the source notes part"
        );

        session
            .apply_ops(
                1,
                &[PptxOp::SetSlideNotes {
                    slide_part: dup_part.clone(),
                    text: "副本备注".into(),
                }],
            )
            .expect("edit duplicate notes");
        let proj = session.project().unwrap();
        assert_eq!(proj.slides[0].notes_text, "原始备注");
        assert_eq!(proj.slides[1].notes_text, "副本备注");
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "duplicate validator errors: {:?}", val.errors);
    }

    #[test]
    fn insert_picture_reuses_identical_media_bytes() {
        let mut session = Session::create_blank().expect("blank");
        let png = tiny_png(0x11);
        session
            .apply_ops(
                0,
                &[
                    PptxOp::InsertPicture {
                        slide_part: SLIDE1.into(),
                        media_ext: "png".into(),
                        image_bytes: png.clone(),
                        x: 100_000,
                        y: 100_000,
                        cx: 900_000,
                        cy: 900_000,
                    },
                    PptxOp::InsertPicture {
                        slide_part: SLIDE1.into(),
                        media_ext: "png".into(),
                        image_bytes: png,
                        x: 1_200_000,
                        y: 100_000,
                        cx: 900_000,
                        cy: 900_000,
                    },
                ],
            )
            .expect("insert pictures");
        assert_eq!(media_count(&session), 1, "identical bytes must share media");
        assert_eq!(slide_image_rel_count(&session, SLIDE1), 1);
        let pictures = session
            .project()
            .unwrap()
            .slides[0]
            .objects
            .iter()
            .filter(|o| o.ref_id.kind == "picture")
            .count();
        assert_eq!(pictures, 2);
    }

    #[test]
    fn replace_picture_reclaims_orphan_media_and_rel() {
        let mut session = Session::create_blank().expect("blank");
        session
            .apply_ops(
                0,
                &[PptxOp::InsertPicture {
                    slide_part: SLIDE1.into(),
                    media_ext: "png".into(),
                    image_bytes: tiny_png(0x11),
                    x: 100_000,
                    y: 100_000,
                    cx: 900_000,
                    cy: 900_000,
                }],
            )
            .expect("insert");
        let pic_ref = session
            .project()
            .unwrap()
            .slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.kind == "picture")
            .unwrap()
            .ref_id
            .clone();
        assert_eq!(media_count(&session), 1);

        session
            .apply_ops(
                1,
                &[PptxOp::ReplacePicture {
                    target: pic_ref,
                    media_ext: "png".into(),
                    image_bytes: tiny_png(0x22),
                }],
            )
            .expect("replace");
        assert_eq!(
            media_count(&session),
            1,
            "replaced media part must be reclaimed"
        );
        assert_eq!(slide_image_rel_count(&session, SLIDE1), 1);
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "replace validator errors: {:?}", val.errors);
    }

    #[test]
    fn set_chart_point_uses_document_order_for_combo_charts() {
        let mut session = Session::create_blank().expect("blank");
        let chart_ref = install_combo_chart(&mut session, SLIDE1, true);

        // Document order is line series (B: 120) first, bar series (C: 180) second.
        session
            .apply_ops(
                0,
                &[PptxOp::SetChartPoint {
                    target: chart_ref.clone(),
                    series_index: 0,
                    point_index: 0,
                    expected_value: 120.0,
                    new_value: 999.0,
                }],
            )
            .expect("edit line series through index 0");

        let chart_body = String::from_utf8(
            session.live.read(CHART_PART).unwrap().to_vec(),
        )
        .unwrap();
        assert!(chart_body.contains("<c:v>999</c:v>"), "line cache updated");
        assert!(chart_body.contains("<c:v>180</c:v>"), "bar series untouched");

        let book = session.live.embedded(BOOK_PART).expect("workbook");
        let wb_main = book.office_part().unwrap();
        let sheet_part = target(&book, &wb_main, "rId1", "worksheet").unwrap();
        let cells = String::from_utf8(book.read(&sheet_part).unwrap().to_vec()).unwrap();
        assert!(cells.contains("<v>999</v>"), "B2 workbook cell updated: {cells}");
        assert!(cells.contains("<v>180</v>"), "C2 workbook cell untouched");

        let err = session
            .apply_ops(
                1,
                &[PptxOp::SetChartPoint {
                    target: chart_ref,
                    series_index: 5,
                    point_index: 0,
                    expected_value: 1.0,
                    new_value: 2.0,
                }],
            )
            .unwrap_err()
            .to_string();
        assert!(err.contains("out of range"), "unexpected error: {err}");
    }

    #[test]
    fn set_chart_point_reports_missing_workbook() {
        let mut session = Session::create_blank().expect("blank");
        let chart_ref = install_combo_chart(&mut session, SLIDE1, false);
        let err = session
            .apply_ops(
                0,
                &[PptxOp::SetChartPoint {
                    target: chart_ref,
                    series_index: 0,
                    point_index: 0,
                    expected_value: 120.0,
                    new_value: 121.0,
                }],
            )
            .unwrap_err()
            .to_string();
        assert!(
            err.contains("no embedded workbook"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn set_object_animation_keeps_other_objects_animations() {
        let mut session = Session::create_blank().expect("blank");
        let proj = session.project().unwrap();
        let first = proj.slides[0].objects[0].ref_id.clone();
        let second = proj.slides[0].objects[1].ref_id.clone();

        session
            .apply_ops(
                0,
                &[PptxOp::SetObjectAnimation {
                    target: first.clone(),
                    effect: "fade".into(),
                }],
            )
            .expect("animate first");
        session
            .apply_ops(
                1,
                &[PptxOp::SetObjectAnimation {
                    target: second.clone(),
                    effect: "fly".into(),
                }],
            )
            .expect("animate second");

        let both = String::from_utf8(session.live.read(SLIDE1).unwrap().to_vec()).unwrap();
        assert!(both.contains(&format!(r#"spid="{}""#, first.shape_id)));
        assert!(
            both.contains(&format!(r#"spid="{}""#, second.shape_id)),
            "second object animation must be kept when adding another: {both}"
        );

        session
            .apply_ops(
                2,
                &[PptxOp::SetObjectAnimation {
                    target: first.clone(),
                    effect: "none".into(),
                }],
            )
            .expect("remove first animation");
        let only_second = String::from_utf8(session.live.read(SLIDE1).unwrap().to_vec()).unwrap();
        assert!(
            !only_second.contains(&format!(r#"spid="{}""#, first.shape_id)),
            "target animation must be removed"
        );
        assert!(
            only_second.contains(&format!(r#"spid="{}""#, second.shape_id)),
            "other object animations must survive"
        );
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "animation validator errors: {:?}", val.errors);
    }

    #[test]
    fn delete_object_removes_shape_and_passes_validator() {
        let mut session = Session::create_blank().expect("blank");
        let proj = session.project().unwrap();
        assert!(proj.slides[0].objects.len() >= 2);
        let victim = proj.slides[0].objects[1].ref_id.clone();
        session
            .apply_ops(0, &[PptxOp::DeleteObject { target: victim.clone() }])
            .expect("delete object");
        let after = session.project().unwrap();
        assert!(after.slides[0]
            .objects
            .iter()
            .all(|o| o.ref_id.shape_id != victim.shape_id));
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "delete object validator errors: {:?}", val.errors);
    }

    #[test]
    fn set_slide_notes_creates_then_updates() {
        let mut session = Session::create_blank().expect("blank");
        // No notes slide in the blank deck: the op must create one (C1).
        session
            .apply_ops(
                0,
                &[PptxOp::SetSlideNotes {
                    slide_part: SLIDE1.into(),
                    text: "新建的备注".into(),
                }],
            )
            .expect("create notes slide");
        assert_eq!(
            session.project().unwrap().slides[0].notes_text,
            "新建的备注"
        );
        let notes_part = find_internal_rel(&session.live, SLIDE1, "/notesSlide")
            .expect("notes relationship created")
            .1;
        assert!(session.live.has_part(&notes_part));
        assert!(
            session
                .live
                .all_part_names()
                .iter()
                .any(|n| n.starts_with("ppt/notesMasters/")),
            "a notes master is created when the package has none"
        );
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "created notes validator errors: {:?}", val.errors);

        // Existing notes slide: update in place instead of creating a second part.
        session
            .apply_ops(
                1,
                &[PptxOp::SetSlideNotes {
                    slide_part: SLIDE1.into(),
                    text: "更新后的备注".into(),
                }],
            )
            .expect("update notes");
        assert_eq!(
            session.project().unwrap().slides[0].notes_text,
            "更新后的备注"
        );
        let notes_after = find_internal_rel(&session.live, SLIDE1, "/notesSlide")
            .expect("notes relationship kept")
            .1;
        assert_eq!(notes_part, notes_after);
    }

    #[test]
    fn insert_shape_rejects_invalid_color_hex() {
        let mut session = Session::create_blank().expect("blank");
        let err = session
            .apply_ops(
                0,
                &[PptxOp::InsertShape {
                    slide_part: SLIDE1.into(),
                    preset: "rect".into(),
                    x: 100_000,
                    y: 100_000,
                    cx: 900_000,
                    cy: 900_000,
                    text: None,
                    fill_hex: Some("\"><bad".into()),
                    stroke_hex: None,
                }],
            )
            .unwrap_err()
            .to_string();
        assert!(err.contains("6-digit RGB hex"), "unexpected error: {err}");
        assert_eq!(session.revision(), 0);
    }

    #[test]
    fn insert_chart_and_literal_point_roundtrip() {
        let mut session = Session::create_blank().expect("blank");
        session
            .apply_ops(
                0,
                &[PptxOp::InsertChart {
                    slide_part: SLIDE1.into(),
                    chart_kind: "bar".into(),
                    categories: vec!["Q1".into(), "Q2".into()],
                    series: vec![ChartSeriesSpec {
                        name: "营收".into(),
                        values: vec![120.0, 180.0],
                    }],
                    x: 900_000,
                    y: 1_200_000,
                    cx: 5_000_000,
                    cy: 3_000_000,
                }],
            )
            .expect("insert chart");
        let chart_ref = session
            .project()
            .unwrap()
            .slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.kind == "chart")
            .expect("chart projected")
            .ref_id
            .clone();
        let chart_part = find_internal_rel(&session.live, SLIDE1, "/chart")
            .expect("chart relationship")
            .1;
        let chart_xml =
            String::from_utf8(session.live.read(&chart_part).unwrap().to_vec()).unwrap();
        assert!(chart_xml.contains("<c:numRef>"));
        assert!(chart_xml.contains("<c:strRef>"));
        assert!(chart_xml.contains("<c:externalData"));
        let book_part = find_internal_rel(&session.live, &chart_part, "/package")
            .expect("embedded workbook relationship")
            .1;
        assert!(session.live.has_part(&book_part), "embedded workbook missing");
        let book_before = session.live.read(&book_part).unwrap();

        session
            .apply_ops(
                1,
                &[PptxOp::SetChartPoint {
                    target: chart_ref,
                    series_index: 0,
                    point_index: 1,
                    expected_value: 180.0,
                    new_value: 210.0,
                }],
            )
            .expect("edit literal point");
        let updated =
            String::from_utf8(session.live.read(&chart_part).unwrap().to_vec()).unwrap();
        assert!(updated.contains("<c:v>210</c:v>"));
        assert!(updated.contains("<c:v>120</c:v>"), "other point untouched");
        let book_after = session.live.read(&book_part).unwrap();
        assert_ne!(book_before, book_after, "embedded workbook not dual-written");

        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "insert chart validator errors: {:?}", val.errors);
    }

    #[test]
    fn group_and_ungroup_preserve_geometry() {
        let mut session = Session::create_blank().expect("blank");
        let proj = session.project().unwrap();
        let first = proj.slides[0].objects[0].ref_id.clone();
        let second = proj.slides[0].objects[1].ref_id.clone();
        let before: Vec<_> = proj.slides[0]
            .objects
            .iter()
            .map(|o| (o.ref_id.shape_id.clone(), o.x, o.y, o.cx, o.cy))
            .collect();

        session
            .apply_ops(
                0,
                &[PptxOp::GroupObjects {
                    slide_part: SLIDE1.into(),
                    targets: vec![first.clone(), second.clone()],
                }],
            )
            .expect("group");
        let slide_xml = String::from_utf8(session.live.read(SLIDE1).unwrap().to_vec()).unwrap();
        assert!(slide_xml.contains("<p:grpSp>"));
        let grouped = session.project().unwrap();
        assert_eq!(grouped.slides[0].objects.len(), 2);
        for obj in &grouped.slides[0].objects {
            assert_eq!(obj.ref_id.group_path.len(), 1);
        }
        for (id, x, y, cx, cy) in &before {
            let obj = grouped.slides[0]
                .objects
                .iter()
                .find(|o| &o.ref_id.shape_id == id)
                .expect("object kept");
            assert_eq!((obj.x, obj.y, obj.cx, obj.cy), (*x, *y, *cx, *cy));
        }

        let child = grouped.slides[0].objects[0].ref_id.clone();
        session
            .apply_ops(1, &[PptxOp::UngroupObjects { target: child }])
            .expect("ungroup");
        let ungrouped = session.project().unwrap();
        assert_eq!(ungrouped.slides[0].objects.len(), 2);
        for obj in &ungrouped.slides[0].objects {
            assert!(obj.ref_id.group_path.is_empty());
        }
        for (id, x, y, cx, cy) in &before {
            let obj = ungrouped.slides[0]
                .objects
                .iter()
                .find(|o| &o.ref_id.shape_id == id)
                .expect("object kept after ungroup");
            assert_eq!((obj.x, obj.y, obj.cx, obj.cy), (*x, *y, *cx, *cy));
        }
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "group validator errors: {:?}", val.errors);
    }

    #[test]
    fn table_merge_split_and_cell_style_roundtrip() {
        let mut session = Session::create_blank().expect("blank");
        session
            .apply_ops(
                0,
                &[PptxOp::InsertTable {
                    slide_part: SLIDE1.into(),
                    rows: 2,
                    cols: 2,
                    x: 500_000,
                    y: 1_200_000,
                    cx: 4_000_000,
                    cy: 1_500_000,
                }],
            )
            .expect("insert table");
        let table_ref = session
            .project()
            .unwrap()
            .slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.kind == "table")
            .unwrap()
            .ref_id
            .clone();

        session
            .apply_ops(
                1,
                &[PptxOp::MergeTableCells {
                    target: table_ref.clone(),
                    row: 0,
                    col: 0,
                    rows: 1,
                    cols: 2,
                }],
            )
            .expect("merge row");
        let merged = String::from_utf8(session.live.read(SLIDE1).unwrap().to_vec()).unwrap();
        assert!(merged.contains(r#"gridSpan="2""#));
        assert!(merged.contains(r#"hMerge="1""#));
        assert!(!merged.contains(r#"rowSpan="#));

        session
            .apply_ops(
                2,
                &[PptxOp::SplitTableCells {
                    target: table_ref.clone(),
                    row: 0,
                    col: 0,
                }],
            )
            .expect("split");
        let split = String::from_utf8(session.live.read(SLIDE1).unwrap().to_vec()).unwrap();
        assert!(!split.contains(r#"gridSpan="2""#));
        assert!(!split.contains(r#"hMerge="1""#));

        session
            .apply_ops(
                3,
                &[PptxOp::SetTableCellStyle {
                    target: table_ref.clone(),
                    row: 1,
                    col: 1,
                    fill_hex: Some("#FFCC00".into()),
                    border_hex: Some("#112233".into()),
                    border_width_pt: Some(1.5),
                }],
            )
            .expect("cell style");
        let styled = String::from_utf8(session.live.read(SLIDE1).unwrap().to_vec()).unwrap();
        assert!(styled.contains(r#"val="FFCC00""#));
        assert!(styled.contains(r#"val="112233""#));
        assert!(styled.contains(r#"<a:lnL w="19050">"#));
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "table validator errors: {:?}", val.errors);
    }

    #[test]
    fn insert_picture_accepts_svg_emf_and_wmf() {
        let mut session = Session::create_blank().expect("blank");
        let svg = br#"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>"#.to_vec();
        session
            .apply_ops(
                0,
                &[
                    PptxOp::InsertPicture {
                        slide_part: SLIDE1.into(),
                        media_ext: "svg".into(),
                        image_bytes: svg,
                        x: 100_000,
                        y: 100_000,
                        cx: 600_000,
                        cy: 600_000,
                    },
                    PptxOp::InsertPicture {
                        slide_part: SLIDE1.into(),
                        media_ext: "emf".into(),
                        image_bytes: vec![1, 2, 3, 4],
                        x: 800_000,
                        y: 100_000,
                        cx: 600_000,
                        cy: 600_000,
                    },
                    PptxOp::InsertPicture {
                        slide_part: SLIDE1.into(),
                        media_ext: "wmf".into(),
                        image_bytes: vec![5, 6, 7, 8],
                        x: 1_500_000,
                        y: 100_000,
                        cx: 600_000,
                        cy: 600_000,
                    },
                ],
            )
            .expect("insert svg/emf/wmf");
        let slide_xml = String::from_utf8(session.live.read(SLIDE1).unwrap().to_vec()).unwrap();
        assert!(slide_xml.contains("asvg:svgBlip"));
        let ct = String::from_utf8(
            session
                .live
                .read("[Content_Types].xml")
                .unwrap()
                .to_vec(),
        )
        .unwrap();
        assert!(ct.contains("image/svg+xml"));
        assert!(ct.contains("image/x-emf"));
        assert!(ct.contains("image/x-wmf"));
        let pictures = session
            .project()
            .unwrap()
            .slides[0]
            .objects
            .iter()
            .filter(|o| o.ref_id.kind == "picture")
            .count();
        assert_eq!(pictures, 3);
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "svg/emf/wmf validator errors: {:?}", val.errors);
    }

    #[test]
    fn projection_reports_strikethrough_stroke_width_background_and_transition_speed() {
        let mut session = Session::create_blank().expect("blank");
        let proj = session.project().unwrap();
        let title = proj.slides[0].objects[0].ref_id.clone();
        session
            .apply_ops(
                0,
                &[
                    PptxOp::SetTextStyle {
                        target: title.clone(),
                        font_size_pt: None,
                        font_family: None,
                        color_hex: None,
                        bold: None,
                        italic: None,
                        underline: None,
                        strikethrough: Some(true),
                        align: None,
                        bullet: None,
                        line_spacing: None,
                        vertical_align: None,
                        text_direction: None,
                    },
                    PptxOp::SetShapeStyle {
                        target: title.clone(),
                        fill_hex: None,
                        no_fill: None,
                        stroke_hex: Some("#112233".into()),
                        stroke_width_pt: Some(2.5),
                    },
                    PptxOp::SetSlideBackground {
                        slide_part: SLIDE1.into(),
                        color_hex: Some("#336699".into()),
                    },
                    PptxOp::SetSlideTransition {
                        slide_part: SLIDE1.into(),
                        effect: "fade".into(),
                        speed: Some("fast".into()),
                    },
                ],
            )
            .expect("apply projection ops");
        let after = session.project().unwrap();
        let obj = &after.slides[0].objects[0];
        assert_eq!(obj.strikethrough, Some(true), "strikethrough projection");
        assert_eq!(obj.stroke_width_pt, Some(2.5), "stroke width projection");
        assert_eq!(obj.stroke_hex.as_deref(), Some("#112233"));
        assert_eq!(after.slides[0].background_hex.as_deref(), Some("#336699"));
        assert_eq!(after.slides[0].transition_speed.as_deref(), Some("fast"));
    }


    // ---- PPT-1.1 tombstoneable journal regressions ----

    fn session_texts(session: &Session) -> Vec<String> {
        session
            .project()
            .expect("project")
            .slides
            .iter()
            .flat_map(|slide| slide.objects.iter())
            .filter_map(|object| object.text.clone())
            .collect()
    }

    fn add_text_op(slide_part: &str, text: &str) -> PptxOp {
        PptxOp::InsertTextbox {
            slide_part: slide_part.to_owned(),
            x: 914_400,
            y: 914_400,
            cx: 2_000_000,
            cy: 600_000,
            text: text.to_owned(),
            text_direction: None,
        }
    }

    #[test]
    fn ppt1_reject_single_proposal_keeps_sibling_and_manual_edits() {
        let mut session = Session::create_blank().expect("blank pptx");
        let slide = session.project().unwrap().slides[0].slide_part.clone();

        let rev = session.revision();
        session
            .apply_ops_with(
                rev,
                &[add_text_op(&slide, "PROPOSAL_A")],
                PptxTxOrigin::AgentDraft,
                Some("turn-a".to_owned()),
            )
            .expect("draft A");
        let rev = session.revision();
        session
            .apply_ops_with(
                rev,
                &[add_text_op(&slide, "PROPOSAL_B")],
                PptxTxOrigin::AgentDraft,
                Some("turn-b".to_owned()),
            )
            .expect("draft B");
        let rev = session.revision();
        session
            .apply_ops_with(rev, &[add_text_op(&slide, "MANUAL_EDIT")], PptxTxOrigin::Manual, None)
            .expect("manual edit");

        let undo_before = session.undo_depth();
        assert_eq!(undo_before, 3);

        let (_, affected, full_reload) = session.reject_proposal("turn-a").expect("reject A");
        assert!(!full_reload);
        assert!(affected.contains(&slide));

        let texts = session_texts(&session);
        assert!(!texts.iter().any(|t| t.contains("PROPOSAL_A")), "A must be tombstoned: {texts:?}");
        assert!(texts.iter().any(|t| t.contains("PROPOSAL_B")), "B must survive: {texts:?}");
        assert!(texts.iter().any(|t| t.contains("MANUAL_EDIT")), "manual must survive: {texts:?}");

        // The undo stack is not destroyed: depth is preserved and undo still works.
        assert_eq!(session.undo_depth(), undo_before);
        let undone = session.undo().expect("undo after reject");
        assert_eq!(undone.revision, session.revision());
        assert!(session.redo_depth() >= 1);
    }

    #[test]
    fn ppt1_accept_save_accepts_only_active_proposals() {
        let mut session = Session::create_blank().expect("blank pptx");
        let slide = session.project().unwrap().slides[0].slide_part.clone();
        let rev = session.revision();
        session
            .apply_ops_with(
                rev,
                &[add_text_op(&slide, "ACTIVE")],
                PptxTxOrigin::AgentDraft,
                Some("turn-a".to_owned()),
            )
            .unwrap();
        let rev = session.revision();
        session
            .apply_ops_with(
                rev,
                &[add_text_op(&slide, "SUPERSEDED")],
                PptxTxOrigin::AgentDraft,
                Some("turn-b".to_owned()),
            )
            .unwrap();
        // Undo drops turn-b's transaction from the cursor window: it is no longer in the package.
        session.undo().unwrap();

        let active = session.active_agent_proposals();
        assert_eq!(active, vec!["turn-a".to_owned()]);
        let texts = session_texts(&session);
        assert!(texts.iter().any(|t| t.contains("ACTIVE")));
        assert!(!texts.iter().any(|t| t.contains("SUPERSEDED")));
    }

    #[test]
    fn ppt1_rebuild_ops_preserve_xmlns_and_flip() {
        let mut session = Session::create_blank().expect("blank pptx");
        let slide = session.project().unwrap().slides[0].slide_part.clone();
        let rev = session.revision();
        session
            .apply_ops_with(rev, &[add_text_op(&slide, "XMLNS_TARGET")], PptxTxOrigin::Manual, None)
            .unwrap();

        // Inject namespace declarations + a flip attribute exactly where the rebuild ops would
        // previously drop them.
        let xml = session.live.read(&slide).expect("slide xml");
        let patched = String::from_utf8(xml.to_vec())
            .unwrap()
            .replace("<a:xfrm", "<a:xfrm xmlns:a14=\"urn:test:a14\" flipH=\"1\"")
            .replace("<a:bodyPr", "<a:bodyPr xmlns:a14=\"urn:test:a14\"");
        session
            .live
            .set(slide.clone(), patched.into_bytes())
            .expect("patch slide");
        let bytes = session.live.render().expect("render");
        let mut reopened = Session::open(bytes).expect("reopen");

        let target = reopened
            .project()
            .unwrap()
            .slides[0]
            .objects
            .iter()
            .find(|object| object.text.as_deref() == Some("XMLNS_TARGET"))
            .expect("target object")
            .ref_id
            .clone();
        let rev = reopened.revision();
        reopened
            .apply_ops(
                rev,
                &[
                    PptxOp::SetGeometry {
                        target: target.clone(),
                        x: 1_200_000,
                        y: 1_000_000,
                        cx: 2_400_000,
                        cy: 800_000,
                        rot: None,
                    },
                    PptxOp::SetTextStyle {
                        target: target.clone(),
                        font_size_pt: Some(24.0),
                        font_family: None,
                        color_hex: None,
                        bold: None,
                        italic: None,
                        underline: None,
                        strikethrough: None,
                        align: None,
                        bullet: None,
                        line_spacing: None,
                        vertical_align: Some("ctr".to_owned()),
                        text_direction: None,
                    },
                ],
            )
            .expect("apply rebuild ops");

        let out = reopened.live.read(&slide).unwrap();
        let root = parse(&out).unwrap();
        let node = find_target_node(&root, &target).unwrap();
        let out_text = String::from_utf8_lossy(&out).into_owned();
        let xfrm = node.path(&["p:spPr", "a:xfrm"]).into_iter().next().unwrap();
        let xfrm_tag = &out_text[xfrm.outer_span.clone()];
        assert!(xfrm_tag.contains("flipH=\"1\""), "flip lost: {xfrm_tag}");
        assert!(xfrm_tag.contains("urn:test:a14"), "xfrm xmlns lost: {xfrm_tag}");
        let body_pr = node.path(&["p:txBody", "a:bodyPr"]).into_iter().next().unwrap();
        let body_tag = &out_text[body_pr.outer_span.clone()];
        assert!(body_tag.contains("urn:test:a14"), "bodyPr xmlns lost: {body_tag}");
    }

    #[test]
    fn ppt13_diagnostics_detect_bounds_overlap_overflow_and_small_font() {
        let mut session = Session::create_blank().expect("blank pptx");
        let slide = session.project().unwrap().slides[0].slide_part.clone();
        let rev = session.revision();
        session
            .apply_ops(
                rev,
                &[
                    PptxOp::InsertTextbox {
                        slide_part: slide.clone(),
                        x: -500_000,
                        y: 100_000,
                        cx: 400_000,
                        cy: 200_000,
                        text: "超长正文".repeat(40),
                        text_direction: None,
                    },
                    PptxOp::InsertTextbox {
                        slide_part: slide.clone(),
                        x: 2_000_000,
                        y: 2_000_000,
                        cx: 2_000_000,
                        cy: 300_000,
                        text: "A".to_owned(),
                        text_direction: None,
                    },
                    PptxOp::InsertTextbox {
                        slide_part: slide.clone(),
                        x: 2_100_000,
                        y: 2_100_000,
                        cx: 2_000_000,
                        cy: 300_000,
                        text: "B".to_owned(),
                        text_direction: None,
                    },
                ],
            )
            .expect("insert textboxes");
        let target = session
            .project()
            .unwrap()
            .slides[0]
            .objects
            .iter()
            .find(|object| object.x < 0)
            .expect("out-of-bounds object")
            .ref_id
            .clone();
        let rev = session.revision();
        session
            .apply_ops(
                rev,
                &[PptxOp::SetTextStyle {
                    target,
                    font_size_pt: Some(8.0),
                    font_family: None,
                    color_hex: None,
                    bold: None,
                    italic: None,
                    underline: None,
                    strikethrough: None,
                    align: None,
                    bullet: None,
                    line_spacing: None,
                    vertical_align: None,
                    text_direction: None,
                }],
            )
            .expect("small font");

        let report = inspect_pptx_session_diagnostics(&session, &[]);
        let codes: Vec<&str> = report.diagnostics.iter().map(|d| d.code.as_str()).collect();
        assert!(codes.contains(&"PPTX_OUT_OF_BOUNDS"), "{codes:?}");
        assert!(codes.contains(&"PPTX_FONT_TOO_SMALL"), "{codes:?}");
        assert!(codes.contains(&"PPTX_TEXT_OVERFLOW"), "{codes:?}");
        assert!(codes.contains(&"PPTX_ELEMENT_OVERLAP"), "{codes:?}");
        assert!(report.error_count >= 1);
        assert!(report.warning_count >= 3);
    }

#[test]
fn ppt14_reject_structural_proposal_requests_full_reload() {
    let mut session = Session::create_blank().expect("blank pptx");
    let rev = session.revision();
    session
        .apply_ops_with(
            rev,
            &[PptxOp::AddSlide {
                insert_after_slide_part: None,
            }],
            PptxTxOrigin::AgentDraft,
            Some("turn-add".to_owned()),
        )
        .expect("add slide draft");
    assert_eq!(session.project().unwrap().slides.len(), 2);
    let (_, affected, full_reload) = session.reject_proposal("turn-add").expect("reject");
    assert!(full_reload, "structural reject must request full reload");
    assert!(affected.contains(&"deck".to_owned()));
    assert_eq!(session.project().unwrap().slides.len(), 1);
}

#[test]
fn ppt21_add_slide_with_layout_and_switch_layout_roundtrip() {
    let mut session = Session::create_blank().expect("blank pptx");
    let layout = "ppt/slideLayouts/slideLayout1.xml".to_owned();
    // Give the layout a real title placeholder so the skeleton materialization is observable.
    let layout_with_ph = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="title"><p:cSld name="Title Slide"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr/><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="914400" y="1828800"/><a:ext cx="10363200" cy="1371600"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"#;
    session
        .live
        .set(layout.clone(), layout_with_ph.as_bytes().to_vec())
        .unwrap();
    let created = op_add_slide_with_layout(&mut session.live, &layout, None).expect("add by layout");
    assert!(created.starts_with("ppt/slides/slide"));
    let projection = session.project().unwrap();
    assert_eq!(projection.slides.len(), 2);
    let new_slide = projection
        .slides
        .iter()
        .find(|slide| slide.slide_part == created)
        .expect("new slide projected");
    assert!(!new_slide.objects.is_empty(), "layout placeholders should be materialized");
    let layout_target = session.slide_layout_name(&created).expect("layout name");
    assert!(!layout_target.is_empty());

    // Second synthetic layout proves SetSlideLayout actually repoints the relationship.
    let layout_xml = session
        .live
        .read("ppt/slideLayouts/slideLayout1.xml")
        .unwrap();
    session
        .live
        .set("ppt/slideLayouts/slideLayout2.xml".to_owned(), layout_xml.to_vec())
        .unwrap();
    ensure_content_type_override(
        &mut session.live,
        "ppt/slideLayouts/slideLayout2.xml",
        "application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml",
    )
    .unwrap();
    let master_rels = "ppt/slideMasters/_rels/slideMaster1.xml.rels";
    let rels_xml = session.live.read(master_rels).unwrap();
    let rels_root = parse(&rels_xml).unwrap();
    let mut out = rels_xml.to_vec();
    let tag = format!(
        "<Relationship Id=\"rIdLayout2\" Type=\"{OFFICE_RELS}/slideLayout\" Target=\"../slideLayouts/slideLayout2.xml\"/>"
    );
    out.splice(rels_root.inner_span.end..rels_root.inner_span.end, tag.into_bytes());
    session.live.set(master_rels.to_owned(), out).unwrap();

    op_set_slide_layout(&mut session.live, &created, "ppt/slideLayouts/slideLayout2.xml")
        .expect("switch layout");
    let (_, resolved) = find_internal_rel(&session.live, &created, "/slideLayout").expect("layout rel");
    assert_eq!(resolved, "ppt/slideLayouts/slideLayout2.xml");

    let (_, saved) = session.save_snapshot().unwrap();
    let report = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
    assert!(report.ok, "layout ops validator errors: {:?}", report.errors);
}

#[test]
fn ppt21_duplicate_slide_notes_backrel_points_to_new_slide() {
    let mut session = Session::create_blank().expect("blank pptx");
    session
        .apply_ops(
            0,
            &[PptxOp::SetSlideNotes {
                slide_part: SLIDE1.into(),
                text: "讲稿".into(),
            }],
        )
        .expect("notes");
    assert!(
        find_internal_rel(&session.live, SLIDE1, "/notesSlide").is_some(),
        "source slide must carry a notes relationship before duplication"
    );
    let new_part = op_duplicate_slide(&mut session.live, SLIDE1).expect("duplicate slide");
    let (_, notes_part) = find_internal_rel(&session.live, &new_part, "/notesSlide")
        .expect("new slide notes relationship");
    let notes_rels = rels_path_for(&notes_part).unwrap();
    let root = parse(&session.live.read(&notes_rels).unwrap()).unwrap();
    let slide_rel = root
        .path(&["rel:Relationship"])
        .into_iter()
        .find(|rel| rel.attr("Type").is_ok_and(|ty| ty.ends_with("/slide")))
        .expect("notes back relationship");
    let resolved = resolve_rel_target(&notes_part, slide_rel.attr("Target").unwrap()).unwrap();
    assert_eq!(resolved, new_part, "notes back-rel must target the duplicated slide");
    assert_ne!(resolved, SLIDE1, "notes back-rel must not keep pointing at the source slide");

    let (_, saved) = session.save_snapshot().unwrap();
    let report = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
    assert!(report.ok, "duplicate validator errors: {:?}", report.errors);
}

#[test]
fn ppt21_delete_slide_reclaims_orphan_chart_and_workbook() {
    let mut session = Session::create_blank().expect("blank pptx");
    let slide2 = op_add_slide(&mut session.live, Some(SLIDE1)).expect("add slide");
    op_insert_chart(
        &mut session.live,
        &slide2,
        "bar",
        &["Q1".into(), "Q2".into()],
        &[ChartSeriesSpec {
            name: "营收".into(),
            values: vec![120.0, 180.0],
        }],
        900_000,
        1_200_000,
        4_000_000,
        2_500_000,
    )
    .expect("insert chart");
    let (_, chart_part) = find_internal_rel(&session.live, &slide2, "/chart").expect("chart rel");
    let (_, book_part) = find_internal_rel(&session.live, &chart_part, "/package").expect("book rel");
    assert!(session.live.has_part(&book_part));

    op_delete_slide(&mut session.live, &slide2).expect("delete slide");
    assert!(!session.live.has_part(&chart_part), "orphan chart must be reclaimed");
    assert!(!session.live.has_part(&book_part), "orphan workbook must be reclaimed");
    let ct = String::from_utf8(session.live.read("[Content_Types].xml").unwrap().to_vec()).unwrap();
    assert!(!ct.contains(&format!("PartName=\"/{chart_part}\"")), "chart CT override left behind");

    let (_, saved) = session.save_snapshot().unwrap();
    let report = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
    assert!(report.ok, "delete GC validator errors: {:?}", report.errors);
}

#[test]
fn ppt21_import_slide_allocates_non_colliding_layout_rel() {
    let source = Session::create_blank().expect("source");
    let src_bytes = source.save_snapshot().unwrap().1;
    let mut target = Session::create_blank().expect("target");
    op_import_slide_from_bytes(&mut target.live, &src_bytes, 0, None).expect("import slide");
    let imported = target.project().unwrap().slides.last().unwrap().slide_part.clone();
    let (_, layout) = find_internal_rel(&target.live, &imported, "/slideLayout")
        .expect("imported slide must have a layout rel");
    assert!(layout.starts_with("ppt/slideLayouts/"));
    let rels = parse(&target.live.read(&rels_path_for(&imported).unwrap()).unwrap()).unwrap();
    let ids: Vec<&str> = rels
        .path(&["rel:Relationship"])
        .iter()
        .filter_map(|r| r.attr("Id").ok())
        .collect();
    assert!(!ids.contains(&"rId999"), "layout rId must be allocated, not hardcoded: {ids:?}");
}

#[test]
fn ppt23_run_style_and_table_cells_projection() {
    let mut session = Session::create_blank().expect("blank");
    let rev = session.revision();
    session
        .apply_ops(
            rev,
            &[PptxOp::InsertTable {
                slide_part: SLIDE1.into(),
                rows: 2,
                cols: 3,
                x: 914_400,
                y: 1_600_000,
                cx: 6_000_000,
                cy: 2_000_000,
            }],
        )
        .expect("insert table");
    let table = session
        .project()
        .unwrap()
        .slides[0]
        .objects
        .iter()
        .find(|object| object.ref_id.kind == "table")
        .expect("table projected")
        .clone();
    assert_eq!(table.table_cells.len(), 6, "2x3 table must expose 6 cell rects");
    for cell in &table.table_cells {
        assert!(cell.x >= table.x && cell.y >= table.y);
        assert!(cell.x + cell.cx <= table.x + table.cx);
        assert!(cell.y + cell.cy <= table.y + table.cy);
    }

    let textbox = session
        .apply_ops(
            session.revision(),
            &[PptxOp::InsertTextbox {
                slide_part: SLIDE1.into(),
                x: 914_400,
                y: 4_000_000,
                cx: 3_000_000,
                cy: 800_000,
                text: "AB".into(),
                text_direction: None,
            }],
        )
        .expect("textbox");
    assert!(!textbox.affected_slide_parts.is_empty());
    let target = session
        .project()
        .unwrap()
        .slides[0]
        .objects
        .iter()
        .find(|object| object.text.as_deref() == Some("AB"))
        .expect("textbox projected")
        .ref_id
        .clone();
    session
        .apply_ops(
            session.revision(),
            &[PptxOp::SetRunTextStyle {
                target: target.clone(),
                paragraph_index: 0,
                run_index: 0,
                font_size_pt: Some(32.0),
                font_family: None,
                color_hex: Some("#1E3A8A".into()),
                bold: Some(true),
                italic: None,
                underline: None,
                strikethrough: None,
            }],
        )
        .expect("run style");
    let styled = session
        .project()
        .unwrap()
        .slides[0]
        .objects
        .iter()
        .find(|object| object.ref_id.shape_id == target.shape_id)
        .unwrap()
        .clone();
    assert_eq!(styled.bold, Some(true));
    assert_eq!(styled.font_size_pt, Some(32.0));
    assert!(session
        .apply_ops(
            session.revision(),
            &[PptxOp::SetRunTextStyle {
                target: target.clone(),
                paragraph_index: 9,
                run_index: 0,
                font_size_pt: None,
                font_family: None,
                color_hex: None,
                bold: Some(true),
                italic: None,
                underline: None,
                strikethrough: None,
            }],
        )
        .is_err());

    let (_, saved) = session.save_snapshot().unwrap();
    let report = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
    assert!(report.ok, "ppt23 validator errors: {:?}", report.errors);
}
